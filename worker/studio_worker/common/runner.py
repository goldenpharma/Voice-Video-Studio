"""Runs one job from start to finish and reports back to the app. Shared by local_server.py and modal_app.py."""

from __future__ import annotations

import os
import shutil
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

import httpx

from ..jobs import REGISTRY
from .client import AppClient
from .context import JobContext
from .errors import JobCancelled, JobError
from . import pretend
from .log import get_logger
from .protocol import derive_keys, unseal

log = get_logger("dhamaka.runner")

# Modal stops a function at 30 minutes; report a timeout a little before that so the app hears it.
DEFAULT_DEADLINE_SECONDS = 29 * 60


def callback_base(request: dict[str, Any], app_base_url: str | None) -> str:
    """The worker's own APP_BASE_URL wins; otherwise the (signed) callback_base from the request."""
    if app_base_url:
        return app_base_url.rstrip("/") + "/api/worker"
    return str(request.get("callback_base") or "").rstrip("/")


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
        timed_out.set()
        cancel.set()
        client.complete("failed", usage=usage(), error_code="worker_timeout", error_detail="ran out of time")

    timer = threading.Timer(deadline_seconds, on_deadline)
    timer.daemon = True
    timer.start()
    try:
        job_input = dict(request.get("input") or {})
        with pretend.scope(job_input.get("pretend") is True):
            result = handler(ctx, job_input)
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
        log.info("job %s failed: %s", job_id, exc.code)
        return client.complete("failed", usage=usage(ctx.usage), error_code=exc.code, error_detail=exc.detail)
    except (httpx.TimeoutException, httpx.NetworkError):
        timer.cancel()
        log.info("job %s failed: network", job_id)
        return client.complete("failed", usage=usage(ctx.usage), error_code="network", error_detail="connection problem")
    except Exception as exc:  # noqa: BLE001 - report the type only; messages can carry request data
        timer.cancel()
        log.info("job %s failed: %s", job_id, type(exc).__name__)
        return client.complete("failed", usage=usage(ctx.usage), error_code="job_error", error_detail=type(exc).__name__)
    finally:
        shutil.rmtree(work, ignore_errors=True)
