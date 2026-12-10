"""A stand-in YouTube for YOUTUBE_MOCK=1 and tests: answers like the real resumable upload (recorded shapes)."""

from __future__ import annotations

import json
from typing import Any

import httpx

VIDEO_ID = "mOcKvId0001"


class FakeYouTube:
    """Keeps what was sent so tests can read it. `fail` maps a step to a status code to answer once."""

    def __init__(self, fail: dict[str, list[int]] | None = None, chunk_ack: int | None = None) -> None:
        self.requests: list[httpx.Request] = []
        self.received = bytearray()
        self.meta: dict[str, Any] | None = None
        self.thumb: bytes | None = None
        self.fail = {k: list(v) for k, v in (fail or {}).items()}
        self.chunk_ack = chunk_ack

    def _fail(self, step: str) -> int | None:
        q = self.fail.get(step)
        return q.pop(0) if q else None

    def handler(self, req: httpx.Request) -> httpx.Response:
        self.requests.append(req)
        url = str(req.url)
        if req.method == "POST" and url.startswith("https://www.googleapis.com/upload/youtube/v3/videos"):
            code = self._fail("start")
            if code:
                return httpx.Response(code, json=_err(code))
            self.meta = json.loads(req.content)
            self.total = int(req.headers["x-upload-content-length"])
            return httpx.Response(200, headers={"Location": "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=SESSION"})
        if req.method == "PUT" and "upload_id=SESSION" in url:
            cr = req.headers["content-range"]
            if cr.startswith("bytes */"):
                return httpx.Response(308, headers={"Range": f"bytes=0-{len(self.received) - 1}"} if self.received else {})
            code = self._fail("chunk")
            if code:
                return httpx.Response(code, json=_err(code))
            start = int(cr.split(" ")[1].split("-")[0])
            assert start == len(self.received), (start, len(self.received))
            self.received += req.content
            if len(self.received) >= self.total:
                return httpx.Response(200, json={"kind": "youtube#video", "id": VIDEO_ID, "status": {"privacyStatus": "private", "publishAt": self.meta["status"]["publishAt"] if self.meta else None}})
            return httpx.Response(308, headers={"Range": f"bytes=0-{len(self.received) - 1}"})
        if req.method == "POST" and url.startswith("https://www.googleapis.com/upload/youtube/v3/thumbnails/set"):
            code = self._fail("thumb")
            if code:
                return httpx.Response(code, json=_err(code))
            self.thumb = bytes(req.content)
            return httpx.Response(200, json={"items": [{"default": {"url": "https://i.ytimg.com/x.jpg"}}]})
        return httpx.Response(404)

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self.handler))


def _err(code: int) -> dict[str, Any]:
    reason = {403: "quotaExceeded", 401: "authError", 400: "invalidPublishAt"}.get(code, "backendError")
    return {"error": {"code": code, "message": "recorded", "errors": [{"reason": reason, "domain": "youtube"}]}}
