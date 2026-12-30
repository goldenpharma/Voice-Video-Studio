"""Runs one job from start to finish and reports back to the app. Shared by local_server.py and modal_app.py."""

from __future__ import annotations

import faulthandler
import os
import shutil
import sys
import tempfile
import threading
import time
import traceback
from pathlib import Path
from typing import Any

import httpx

from ..jobs import REGISTRY
from .client import AppClient
from . import pretend
from .context import JobContext
from .errors import JobCancelled, JobError
from .log import get_logger
from .protocol import derive_keys, unseal

log = get_logger("dhamaka.runner")

# Modal stops a function at 30 minutes; report a timeout a little before that so the app hears it.
DEFAULT_DEADLINE_SECONDS = 29 * 60
# A job that has not reported any progress for this long is stuck (a hung download, decoder or model): it is stopped
# and the app is told which step it was on, instead of waiting out the 29 minutes in silence (LG video, 15/12/2026:
# the voiceover check sat at "5%" for 29 minutes, was tried again and sat there again — an hour with no answer).
DEFAULT_STALL_SECONDS = 12 * 60


def callback_base(request: dict[str, Any], app_base_url: str | None) -> str:
    """The worker's own APP_BASE_URL wins; otherwise the (signed) callback_base from the request."""
    if app_base_url:
        return app_base_url.rstrip("/") + "/api/worker"
    return str(request.get("callback_base") or "").rstrip("/")


def crash_place(exc: BaseException, frames: int = 6) -> str:
    """Where an unexpected error happened: file, line and function of the last few steps, newest first.

    Only places in the code — never the error's message or any values, which can carry request data or keys.
    Example: "whisper.py:88 transcribe < align.py:41 run < runner.py:140 run_job".
    """
    steps = traceback.extract_tb(exc.__traceback__)[-frames:]
    return " < ".join(f"{Path(s.filename).name}:{s.lineno} {s.name}" for s in reversed(steps))


def scratch_root() -> Path:
    root = os.environ.get("WORKER_SCRATCH_DIR")
    return Path(root) if root else Path(tempfile.gettempdir()) / "dhamaka-scratch"


def run_job(
    request: dict[str, Any],
    secret: str,
    cancel_event: threading.Event | None = None,
    *,
    app_base_url: str | None = None,
    http: httpx.Client | None = None,
    min_interval: float = 2.0,
    deadline_seconds: float = DEFAULT_DEADLINE_SECONDS,
    stall_seconds: float = DEFAULT_STALL_SECONDS,
    exit_when_stuck: bool = False,
    scratch: Path | None = None,
) -> dict[str, Any] | None:
    """Returns the completion body sent to the app (None when the job was stopped)."""
    job_id = str(request["job_id"])
    job_type = str(request.get("type", ""))
    compute = str(request.get("compute", "cpu"))
    cancel = cancel_event or threading.Event()
    keys = derive_keys(secret)
    client = AppClient(callback_base(request, app_base_url), keys.sign, job_id, http=http, min_interval=min_interval)
    started = time.monotonic()
    log.info("job %s type %s started", job_id, job_type)

    def usage(extra: dict[str, Any] | None = None) -> dict[str, Any]:
        return {"compute_seconds": round(time.monotonic() - started, 2), "compute": compute, **(extra or {})}

    try:
        opened = unseal(keys.seal, job_id, request.get("sealed_keys"))
    except ValueError:
        return client.complete("failed", usage=usage(), error_code="bad_signature", error_detail="sealed keys did not open")

    handler = REGISTRY.get(job_type)
    if handler is None:
        return client.complete("failed", usage=usage(), error_code="unknown_job", error_detail=job_type[:64])

    work = (scratch or scratch_root()) / job_id
    work.mkdir(parents=True, exist_ok=True)
    ctx = JobContext(job_id, job_type, compute, client, opened, work, cancel)

    timed_out = threading.Event()

    def on_deadline() -> None:
        if timed_out.is_set():
            return
        timed_out.set()
        cancel.set()
        client.complete("failed", usage=usage(), error_code="worker_timeout", error_detail="ran out of time")

    timer = threading.Timer(deadline_seconds, on_deadline)
    timer.daemon = True
    timer.start()

    finished = threading.Event()

    def watch_stall() -> None:
        while not finished.wait(min(30.0, max(0.05, stall_seconds / 4))):
            quiet = time.monotonic() - ctx.last_news
            if quiet < stall_seconds or timed_out.is_set():
                continue
            timed_out.set()
            cancel.set()
            # Where it hung goes to the worker log (thread stacks hold no keys or request data).
            log.info("job %s stuck for %.0f s at %r; thread stacks follow", job_id, quiet, ctx.last_message)
            faulthandler.dump_traceback(file=sys.stderr, all_threads=True)
            minutes = max(1, round(stall_seconds / 60))
            client.complete("failed", usage=usage(ctx.usage), error_code="worker_stuck", error_detail=f"No progress for {minutes} minutes at: {ctx.last_message}")
            if exit_when_stuck:
                # On Modal the hung call would keep the (paid) container busy until the 30-minute limit: end it now.
                sys.stderr.flush()
                os._exit(3)
            return

    watcher = threading.Thread(target=watch_stall, name=f"stall-{job_id[:8]}", daemon=True)
    watcher.start()
    try:
        data = dict(request.get("input") or {})
        with pretend.job(data):
            result = handler(ctx, data)
        timer.cancel()
        if timed_out.is_set():
            return None
        if ctx.cancelled():
            log.info("job %s stopped", job_id)
            return None
        body = client.complete("done", result=result or {}, files=ctx.files, usage=usage(ctx.usage))
        log.info("job %s type %s done in %.1f s", job_id, job_type, time.monotonic() - started)
        return body
    except JobCancelled:
        timer.cancel()
        log.info("job %s stopped", job_id)
        return None
    except JobError as exc:
        timer.cancel()
        if timed_out.is_set():
            return None
        log.info("job %s type %s failed: %s (%s)", job_id, job_type, exc.code, (exc.detail or "")[:300])
        return client.complete("failed", usage=usage(ctx.usage), error_code=exc.code, error_detail=exc.detail)
    except (httpx.TimeoutException, httpx.NetworkError):
        timer.cancel()
        log.info("job %s failed: network", job_id)
        return client.complete("failed", usage=usage(ctx.usage), error_code="network", error_detail="connection problem")
    except Exception as exc:  # noqa: BLE001 - report the type and the place only; messages can carry request data
        timer.cancel()
        where = crash_place(exc)
        detail = f"{type(exc).__name__} at {where}" if where else type(exc).__name__
        log.info("job %s type %s failed: %s", job_id, job_type, detail)
        return client.complete("failed", usage=usage(ctx.usage), error_code="job_error", error_detail=detail[:2000])
    finally:
        finished.set()
        shutil.rmtree(work, ignore_errors=True)
