"""Worker -> app calls: progress, upload-url, download-url, complete. Every call is HMAC-signed."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Callable

import httpx

from .errors import JobCancelled, JobError
from .log import get_logger
from .protocol import signed_headers

log = get_logger("dhamaka.client")


class AppClient:
    def __init__(
        self,
        base_url: str,
        k_sign: bytes,
        job_id: str,
        http: httpx.Client | None = None,
        min_interval: float = 2.0,
        clock: Callable[[], float] = time.monotonic,
        retry_pause: float = 1.0,
    ) -> None:
        self.base = base_url.rstrip("/")
        self.k_sign = k_sign
        self.job_id = job_id
        self.http = http or httpx.Client(timeout=httpx.Timeout(30.0, connect=10.0))
        self.min_interval = min_interval
        self.clock = clock
        self.retry_pause = retry_pause
        self.seq = 0
        self._last_progress: float | None = None
        self.finished_on_app = False  # set when the app says the job is finished or stopped (409)

    def _next_seq(self) -> int:
        self.seq += 1
        return self.seq

    def _post(self, route: str, body: dict[str, Any], tries: int = 1) -> httpx.Response:
        raw = json.dumps(body, separators=(",", ":"))
        last: Exception | None = None
        for attempt in range(tries):
            try:
                res = self.http.post(f"{self.base}/{route}", content=raw.encode("utf-8"), headers=signed_headers(self.k_sign, raw))
                if res.status_code >= 500 and attempt + 1 < tries:
                    time.sleep(self.retry_pause * (attempt + 1))
                    continue
                return res
            except httpx.HTTPError as exc:
                last = exc
                if attempt + 1 < tries:
                    time.sleep(self.retry_pause * (attempt + 1))
        assert last is not None
        raise last

    def _check(self, res: httpx.Response, what: str) -> dict[str, Any]:
        if res.status_code == 409:
            self.finished_on_app = True
            raise JobCancelled()
        if res.status_code == 401:
            raise JobError("bad_signature", f"app refused the {what} call")
        if res.status_code >= 400:
            raise JobError("app_refused", f"{what} answered {res.status_code}")
        return res.json()

    def progress(self, percent: float, message: str, force: bool = False, detail: dict[str, Any] | None = None) -> bool:
        """Sends progress at most once every `min_interval` seconds. False when skipped.

        `detail` (small, no keys) is for job types whose screen shows more than a bar, e.g. one paragraph's state;
        progress that carries detail is always sent.
        """
        now = self.clock()
        if not force and detail is None and self._last_progress is not None and now - self._last_progress < self.min_interval:
            return False
        self._last_progress = now
        body: dict[str, Any] = {"job_id": self.job_id, "seq": self._next_seq(), "percent": max(0, min(100, round(percent))), "message": message[:200]}
        if detail is not None:
            body["detail"] = detail
        try:
            res = self._post("progress", body)
        except httpx.HTTPError:
            log.warning("job %s progress not delivered", self.job_id)
            return False
        if res.status_code == 409:
            self.finished_on_app = True
            raise JobCancelled()
        return res.status_code == 200

    def upload_url(self, kind: str, ext: str, content_type: str, size: int) -> dict[str, str]:
        res = self._post("upload-url", {"job_id": self.job_id, "kind": kind, "ext": ext, "content_type": content_type, "bytes": size}, tries=3)
        data = self._check(res, "upload-url")
        return {"upload_url": data["upload_url"], "path": data["path"]}

    def download_url(self, path: str) -> str:
        res = self._post("download-url", {"job_id": self.job_id, "path": path}, tries=3)
        return str(self._check(res, "download-url")["url"])

    def put_file(self, url: str, local: Path, content_type: str) -> None:
        with local.open("rb") as fh:
            res = self.http.put(url, content=fh.read(), headers={"Content-Type": content_type, "x-upsert": "false"}, timeout=600.0)
        if res.status_code >= 400:
            raise JobError("provider_5xx" if res.status_code >= 500 else "upload_failed", f"storage answered {res.status_code}")

    def get_file(self, url: str, dest: Path, max_seconds: float = 600.0) -> Path:
        """Downloads an input file. Stops with a clear reason when the whole download takes longer than `max_seconds`
        (a stalled connection used to wait on every read in turn and could hold a job until the 30-minute limit)."""
        started = self.clock()
        with self.http.stream("GET", url, timeout=httpx.Timeout(60.0, connect=15.0)) as res:
            if res.status_code >= 400:
                raise JobError("input_missing", f"download answered {res.status_code}")
            with dest.open("wb") as fh:
                for chunk in res.iter_bytes():
                    fh.write(chunk)
                    if self.clock() - started > max_seconds:
                        raise JobError("network", f"downloading the input took more than {int(max_seconds // 60)} minutes")
        return dest

    def complete(
        self,
        status: str,
        result: dict[str, Any] | None = None,
        files: list[dict[str, Any]] | None = None,
        usage: dict[str, Any] | None = None,
        error_code: str | None = None,
        error_detail: str | None = None,
    ) -> dict[str, Any]:
        body = {
            "job_id": self.job_id,
            "seq": self._next_seq(),
            "status": status,
            "result": result or {},
            "files": files or [],
            "usage": usage or {},
            "error_code": error_code,
            "error_detail": error_detail,
        }
        try:
            res = self._post("complete", body, tries=4)
            log.info("job %s complete sent (%s) -> %s", self.job_id, status, res.status_code)
        except httpx.HTTPError:
            log.warning("job %s complete could not reach the app", self.job_id)
        return body
