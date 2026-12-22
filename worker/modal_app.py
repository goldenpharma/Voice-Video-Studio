"""Thin Modal wrapper for the worker (app `dhamaka-worker`). All job code lives in studio_worker/.

Deploy (main session, once the owner has a Modal account):
    modal secret create dhamaka-worker WORKER_SHARED_SECRET=<64 hex chars> APP_BASE_URL=https://<the app address>
    modal deploy worker/modal_app.py

Check this file without a Modal account:
    python worker/modal_app.py --dry-run
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

APP_NAME = "dhamaka-worker"
SECRET_NAME = "dhamaka-worker"
MODELS_VOLUME = "dhamaka-models"
CACHE_VOLUME = "dhamaka-cache"
JOBS_DICT = "dhamaka-jobs"
# Volumes mount under /vol. Modal refuses to mount a volume on a non-empty path, so nothing may
# point into a volume before it is mounted (see MODEL_CACHE_ENV below).
MODELS_DIR = "/vol/models"
CACHE_DIR = "/vol/cache"
IDLE_SECONDS = 120  # pools sleep after 2 minutes idle (Assumed A3.1)
TIMEOUT_SECONDS = 30 * 60

POOLS: dict[str, dict[str, Any]] = {
    "run_cpu": {"cpu": 8, "memory_mb": 16 * 1024, "gpu": None, "timeout": TIMEOUT_SECONDS, "image": "cpu"},
    "run_gpu": {"cpu": None, "memory_mb": None, "gpu": "T4", "timeout": TIMEOUT_SECONDS, "image": "gpu"},
}
APT_PACKAGES = ["ffmpeg", "fonts-dejavu-core", "fonts-noto-core", "fonts-noto-ui-core", "fonts-inter"]
GPU_PIP = ["torch", "faster-whisper", "kokoro", "chatterbox-tts"]
ENV = {
    "WORKER_SCRATCH_DIR": f"{CACHE_DIR}/scratch",
    "WORKER_ASSETS_DIR": "/worker-assets",
    "WORKER_RENDER_CACHE": f"{CACHE_DIR}/render-scenes",
    # Version mark: the commit this worker was deployed from (set by the deploy workflow), shown in the app.
    "WORKER_BUILD": (os.environ.get("WORKER_BUILD_SHA") or "manual")[:7],
}
# Model download folders live on the models volume. They are set only when a job starts (in _run),
# NOT as image env: with them in the image env, the GPU container's start-up wrote into
# /vol/models before the volume was mounted, and Modal failed every start with
# "cannot mount volume on non-empty path" (run_gpu crash-looped, 11/12/2026).
MODEL_CACHE_ENV = {
    "HF_HOME": f"{MODELS_DIR}/huggingface",
    "TORCH_HOME": f"{MODELS_DIR}/torch",
    "XDG_CACHE_HOME": f"{MODELS_DIR}/cache",
}


def summary() -> dict[str, Any]:
    return {
        "app": APP_NAME,
        "secret": SECRET_NAME,
        "secret_values": ["WORKER_SHARED_SECRET", "APP_BASE_URL"],
        "volumes": {MODELS_DIR: MODELS_VOLUME, CACHE_DIR: CACHE_VOLUME},
        "pools": POOLS,
        "idle_seconds": IDLE_SECONDS,
        "apt": APT_PACKAGES,
        "cpu_requirements": "requirements-cpu.txt",
        "gpu_extra": GPU_PIP,
        "web_endpoint": "web (FastAPI: /health, /jobs, /jobs/{id}/cancel)",
        "assets": "worker/assets -> /worker-assets (fonts, sound effects)",
        "scheduled": {"purge_cache": "every hour, deletes cache files older than 24 hours"},
    }


if __name__ == "__main__" and "--dry-run" in sys.argv:
    print(json.dumps(summary(), indent=2))
    sys.exit(0)

import modal  # noqa: E402  (only needed past the dry-run)

app = modal.App(APP_NAME)
secret = modal.Secret.from_name(SECRET_NAME)
models = modal.Volume.from_name(MODELS_VOLUME, create_if_missing=True)
cache = modal.Volume.from_name(CACHE_VOLUME, create_if_missing=True)
calls = modal.Dict.from_name(JOBS_DICT, create_if_missing=True)

cpu_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(*APT_PACKAGES)
    .pip_install_from_requirements(str(HERE / "requirements-cpu.txt"))
    .env(ENV)
    .add_local_python_source("studio_worker")
    .add_local_dir(str(HERE / "assets"), "/worker-assets")
)
gpu_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(*APT_PACKAGES)
    # Modal copies only the named file into the build, so `-r` includes cannot work: install both lists.
    .pip_install_from_requirements(str(HERE / "requirements-cpu.txt"))
    .pip_install_from_requirements(str(HERE / "requirements-gpu.txt"))
    .env({**ENV, "WORKER_REQUIRE_GPU": "1"})
    .add_local_python_source("studio_worker")
    .add_local_dir(str(HERE / "assets"), "/worker-assets")
)


def _run(request: dict[str, Any]) -> None:
    # Before any model library is imported, so they all read these (see MODEL_CACHE_ENV).
    os.environ.update(MODEL_CACHE_ENV)
    from studio_worker.common.runner import run_job

    try:
        run_job(request, os.environ.get("WORKER_SHARED_SECRET", ""), app_base_url=os.environ.get("APP_BASE_URL") or None, exit_when_stuck=True)
    finally:
        try:
            cache.commit()
        except Exception:  # noqa: BLE001
            pass
        try:
            calls.pop(str(request.get("job_id")), None)
        except Exception:  # noqa: BLE001
            pass


@app.function(
    image=cpu_image,
    cpu=POOLS["run_cpu"]["cpu"],
    memory=POOLS["run_cpu"]["memory_mb"],
    timeout=TIMEOUT_SECONDS,
    secrets=[secret],
    volumes={CACHE_DIR: cache},
    scaledown_window=IDLE_SECONDS,
)
def run_cpu(request: dict[str, Any]) -> None:
    _run(request)


@app.function(
    image=gpu_image,
    gpu=POOLS["run_gpu"]["gpu"],
    timeout=TIMEOUT_SECONDS,
    secrets=[secret],
    volumes={MODELS_DIR: models, CACHE_DIR: cache},
    scaledown_window=IDLE_SECONDS,
)
def run_gpu(request: dict[str, Any]) -> None:
    _run(request)


@app.function(image=cpu_image, volumes={CACHE_DIR: cache}, schedule=modal.Period(hours=1), timeout=600)
def purge_cache() -> int:
    from studio_worker.common.cache import purge_older_than

    cache.reload()
    deleted = purge_older_than(Path(CACHE_DIR), 24)
    cache.commit()
    return deleted


@app.function(image=cpu_image, secrets=[secret], scaledown_window=IDLE_SECONDS, timeout=60)
@modal.asgi_app()
def web():
    from studio_worker.server import create_app

    def dispatch(request: dict[str, Any]) -> None:
        fn = run_gpu if request.get("compute") == "gpu" else run_cpu
        call = fn.spawn(request)
        calls[str(request["job_id"])] = call.object_id

    def cancel(job_id: str) -> None:
        call_id = calls.get(job_id)
        if call_id:
            modal.FunctionCall.from_id(call_id).cancel()
            calls.pop(job_id, None)

    return create_app(lambda: os.environ.get("WORKER_SHARED_SECRET"), dispatch, cancel)
