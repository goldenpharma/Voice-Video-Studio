"""What a job handler gets: progress, upload, download, key, cancelled."""

from __future__ import annotations

import mimetypes
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .client import AppClient
from .errors import JobCancelled, JobError


class JobContext:
    def __init__(
        self,
        job_id: str,
        job_type: str,
        compute: str,
        client: AppClient,
        keys: dict[str, str],
        scratch: Path,
        cancel_event: threading.Event,
    ) -> None:
        self.job_id = job_id
        self.type = job_type
        self.compute = compute
        self._client = client
        self._keys = keys
        self.scratch = scratch
        self._cancel = cancel_event
        self.files: list[dict[str, Any]] = []
        self.usage: dict[str, Any] = {}
        # What the job last said it was doing, and when (the runner's stall watchdog reads these).
        self.last_news = time.monotonic()
        self.last_message = "Starting"

    def __repr__(self) -> str:  # never shows keys
        return f"JobContext(job_id={self.job_id!r}, type={self.type!r})"

    def cancelled(self) -> bool:
        return self._cancel.is_set() or self._client.finished_on_app

    def check_cancelled(self) -> None:
        if self.cancelled():
            raise JobCancelled()

    def progress(self, percent: float, message: str, force: bool = False, detail: dict[str, Any] | None = None) -> None:
        self.check_cancelled()
        self.last_news = time.monotonic()
        self.last_message = message[:200]
        try:
            self._client.progress(percent, message, force=force, detail=detail)
        except JobCancelled:
            self._cancel.set()
            raise

    def key(self, name: str) -> str:
        value = self._keys.get(name)
        if not value:
            raise JobError("missing_key", f"{name} was not sent with this job")
        return value

    def upload(self, local_path: str | Path, kind: str, content_type: str | None = None) -> str:
        """Uploads a result file with a short-lived signed link from the app. Returns its storage path."""
        self.check_cancelled()
        p = Path(local_path)
        ext = p.suffix.lstrip(".").lower() or "bin"
        ctype = content_type or mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        size = p.stat().st_size
        link = self._client.upload_url(kind, ext, ctype, size)
        self._client.put_file(link["upload_url"], p, ctype)
        self.files.append({"path": link["path"], "kind": kind, "bytes": size, "content_type": ctype})
        return link["path"]

    def download(self, url_or_path: str, name: str | None = None) -> Path:
        """Fetches an input file: a signed link from the job input, or a storage path (asks the app for a link)."""
        self.check_cancelled()
        url = url_or_path if url_or_path.startswith(("http://", "https://")) else self._client.download_url(url_or_path)
        filename = name or Path(urlparse(url_or_path).path).name or "input.bin"
        dest = self.scratch / filename
        return self._client.get_file(url, dest)
