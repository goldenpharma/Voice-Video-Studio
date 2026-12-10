"""The worker's HTTP protocol on this computer, for builders and tests (no Modal account needed).

    cd worker && WORKER_SHARED_SECRET=<secret> APP_BASE_URL=http://localhost:3000 .venv/bin/python local_server.py

Jobs run in background threads. In the app, set WORKER_MODE=local, LOCAL_WORKER_URL=http://localhost:8787
and LOCAL_WORKER_SECRET=<the same secret> (or save the address and secret in Settings).
"""

from __future__ import annotations

import os
import threading
from typing import Any

from studio_worker.common.runner import run_job
from studio_worker.server import create_app


class LocalDispatcher:
    def __init__(self, secret: str | None, app_base_url: str | None) -> None:
        self.secret = secret
        self.app_base_url = app_base_url
        self.cancels: dict[str, threading.Event] = {}
        self.lock = threading.Lock()

    def dispatch(self, request: dict[str, Any]) -> None:
        job_id = str(request["job_id"])
        event = threading.Event()
        with self.lock:
            old = self.cancels.get(job_id)
            if old:
                old.set()  # a resend of the same job replaces the old run
            self.cancels[job_id] = event

        def work() -> None:
            try:
                run_job(request, self.secret or "", event, app_base_url=self.app_base_url)
            finally:
                with self.lock:
                    if self.cancels.get(job_id) is event:
                        del self.cancels[job_id]

        threading.Thread(target=work, name=f"job-{job_id[:8]}", daemon=True).start()

    def cancel(self, job_id: str) -> None:
        with self.lock:
            event = self.cancels.get(job_id)
        if event:
            event.set()


def build(secret: str | None = None, app_base_url: str | None = None):
    secret = secret if secret is not None else os.environ.get("WORKER_SHARED_SECRET")
    app_base_url = app_base_url if app_base_url is not None else os.environ.get("APP_BASE_URL")
    d = LocalDispatcher(secret, app_base_url)
    return create_app(lambda: d.secret, d.dispatch, d.cancel), d


app, dispatcher = build()

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "8787")), log_level="warning")
