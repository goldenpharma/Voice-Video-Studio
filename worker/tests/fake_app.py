"""A fake studio app for worker tests: checks signatures, records callbacks, stores uploads in memory."""

from __future__ import annotations

import json
import time
from typing import Any

import httpx

from studio_worker.common.protocol import derive_keys, verify


class FakeApp:
    def __init__(self, secret: str, finished: bool = False) -> None:
        self.k_sign = derive_keys(secret).sign
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.storage: dict[str, bytes] = {}
        self.refused = 0
        self.finished = finished
        self.files = {"projects/p/voiceover/a.mp3": b"ID3fake"}

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if request.method == "PUT" and path.startswith("/storage/"):
            self.storage[path.removeprefix("/storage/")] = request.content
            return httpx.Response(200, json={"Key": path})
        if request.method == "GET" and path.startswith("/files/"):
            name = path.removeprefix("/files/")
            if name not in self.files:
                return httpx.Response(404, content=b"gone")
            return httpx.Response(200, content=self.files[name])
        raw = request.content.decode("utf-8")
        why = verify(self.k_sign, request.headers.get("x-studio-timestamp"), request.headers.get("x-studio-signature"), raw, time.time())
        if why:
            self.refused += 1
            return httpx.Response(401, json={"ok": False, "error": why})
        body = json.loads(raw)
        route = path.rsplit("/", 1)[-1]
        self.calls.append((route, body))
        if self.finished and route in ("progress", "upload-url"):
            return httpx.Response(409, json={"ok": False, "error": "job_finished"})
        if route == "upload-url":
            p = f"tools/system/{len(self.storage)}.{body['ext']}"
            return httpx.Response(200, json={"ok": True, "upload_url": f"https://app.test/storage/{p}", "path": p})
        if route == "download-url":
            return httpx.Response(200, json={"ok": True, "url": f"https://app.test/files/{body['path']}"})
        return httpx.Response(200, json={"ok": True})

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self.handler))

    def routes(self) -> list[str]:
        return [r for r, _ in self.calls]
