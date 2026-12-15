"""The worker's HTTP endpoints, shared by local_server.py (threads) and modal_app.py (Modal spawn).

GET  /health                 unsigned -> {ok, version}
POST /jobs                   signed   -> 202 {accepted: true}; the job runs in the background
POST /jobs/{job_id}/cancel   signed   -> {ok: true}
Request bodies carry sealed keys, so they are never logged.
"""

from __future__ import annotations

import os

import json
import re
from typing import Any, Callable

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from . import VERSION
from .common.log import get_logger, setup_logging
from .common.protocol import derive_keys, verify

log = get_logger("dhamaka.server")
JOB_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
JOB_TYPE = re.compile(r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$")


def create_app(
    get_secret: Callable[[], str | None],
    dispatch: Callable[[dict[str, Any]], None],
    cancel: Callable[[str], None],
) -> FastAPI:
    setup_logging()
    app = FastAPI(title="dhamaka-worker", docs_url=None, redoc_url=None, openapi_url=None)

    def check(raw: bytes, request: Request) -> JSONResponse | None:
        secret = get_secret()
        if not secret:
            return JSONResponse({"ok": False, "error": "not_configured"}, status_code=503)
        why = verify(derive_keys(secret).sign, request.headers.get("x-studio-timestamp"), request.headers.get("x-studio-signature"), raw)
        if why:
            log.info("refused a request: %s", why)
            return JSONResponse({"ok": False, "error": why}, status_code=401)
        return None

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"ok": True, "version": VERSION, "build": (os.environ.get("WORKER_BUILD") or "manual")[:12]}

    @app.post("/jobs")
    async def jobs(request: Request) -> JSONResponse:
        raw = await request.body()
        refused = check(raw, request)
        if refused:
            return refused
        try:
            body = json.loads(raw)
        except ValueError:
            return JSONResponse({"ok": False, "error": "bad_request"}, status_code=400)
        if not isinstance(body, dict) or not JOB_ID.match(str(body.get("job_id", ""))) or not JOB_TYPE.match(str(body.get("type", ""))):
            return JSONResponse({"ok": False, "error": "bad_request"}, status_code=400)
        if body.get("compute", "cpu") not in ("cpu", "gpu"):
            return JSONResponse({"ok": False, "error": "bad_request"}, status_code=400)
        log.info("job %s type %s accepted (%s)", body["job_id"], body["type"], body.get("compute", "cpu"))
        dispatch(body)
        return JSONResponse({"accepted": True}, status_code=202)

    @app.post("/jobs/{job_id}/cancel")
    async def cancel_job(job_id: str, request: Request) -> JSONResponse:
        raw = await request.body()
        refused = check(raw, request)
        if refused:
            return refused
        if not JOB_ID.match(job_id):
            return JSONResponse({"ok": False, "error": "bad_request"}, status_code=400)
        cancel(job_id)
        log.info("job %s cancel asked", job_id)
        return JSONResponse({"ok": True})

    return app
