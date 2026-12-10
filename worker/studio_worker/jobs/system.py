"""Phase 3 jobs: system.ping (cpu) and system.gpu_check (gpu)."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import time
from typing import Any

from .. import VERSION
from ..common.errors import JobError

TEST_FILE_BYTES = 1024


def ping(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Calls progress twice, uploads a 1 KB text file, completes."""
    pause = float(data.get("pause", 2.1))
    ctx.progress(30, "Worker is awake")
    time.sleep(max(0.0, min(pause, 10.0)))
    path = ctx.scratch / "worker-test.txt"
    line = "Khasim's Dhamaka Studio worker test file.\n"
    text = (line * (TEST_FILE_BYTES // len(line) + 1))[:TEST_FILE_BYTES]
    path.write_text(text, encoding="ascii")
    ctx.progress(70, "Saving a test file", force=True)
    ctx.upload(path, "test", "text/plain")
    return {"pong": True, "worker_version": VERSION, "python": platform.python_version()}


def _gpu_name() -> str | None:
    try:
        import torch  # type: ignore[import-not-found]

        if torch.cuda.is_available():
            return str(torch.cuda.get_device_name(0))
    except Exception:  # noqa: BLE001 - torch is only on the GPU image
        pass
    if shutil.which("nvidia-smi"):
        try:
            out = subprocess.run(
                ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, timeout=20, check=False
            )
            name = out.stdout.strip().splitlines()[0] if out.stdout.strip() else ""
            return name or None
        except Exception:  # noqa: BLE001
            return None
    return None


def gpu_check(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Reports the GPU name. On the GPU pool (WORKER_REQUIRE_GPU=1) a missing GPU is an error."""
    ctx.progress(20, "Looking for the graphics card")
    name = _gpu_name()
    if name is None and os.environ.get("WORKER_REQUIRE_GPU") == "1":
        raise JobError("no_gpu", "no GPU visible")
    return {"gpu": name, "worker_version": VERSION}
