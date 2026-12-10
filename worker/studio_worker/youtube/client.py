"""Resumable videos.insert and thumbnails.set.

- The access token arrives sealed with the job (made fresh by the app for each send); it is never logged.
- The video goes up in 8 MB pieces; a 5xx answer is retried once after asking YouTube how much it already has.
- privacyStatus=private with publishAt (UTC), selfDeclaredMadeForKids, containsSyntheticMedia (rule 3: altered or
  synthetic content), defaultLanguage and defaultAudioLanguage. No captions (rule 14) and no A/B test (rule 13).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable

import httpx

from ..common.errors import JobError

UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
THUMB_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set"
CHUNK = 8 * 1024 * 1024
TIMEOUT = httpx.Timeout(60.0, connect=15.0)

Progress = Callable[[float], None]


def error_code(res: httpx.Response) -> str:
    """Plain codes the app turns into words: yt_quota, yt_auth, yt_rejected or provider_5xx."""
    if res.status_code >= 500:
        return "provider_5xx"
    if res.status_code == 401:
        return "yt_auth"
    try:
        body = res.json()
        reasons = {str(e.get("reason", "")) for e in (body.get("error", {}).get("errors") or []) if isinstance(e, dict)}
    except Exception:
        reasons = set()
    if res.status_code in (403, 429) and reasons & {"quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "uploadLimitExceeded"}:
        return "yt_quota"
    if res.status_code == 403 and reasons & {"forbidden", "insufficientPermissions"}:
        return "yt_auth"
    return "yt_rejected"


def metadata(data: dict[str, Any]) -> dict[str, Any]:
    lang = "ta" if data.get("language") == "ta" else "en-US"
    tags = [str(t)[:100] for t in (data.get("tags") or []) if str(t).strip()][:30]
    return {
        "snippet": {
            "title": str(data.get("title") or "")[:100],
            "description": str(data.get("description") or "")[:5000],
            "tags": tags,
            "categoryId": str(data.get("category_id") or "28"),
            "defaultLanguage": lang,
            "defaultAudioLanguage": lang,
        },
        "status": {
            "privacyStatus": "private",
            "publishAt": str(data.get("publish_at") or ""),
            "selfDeclaredMadeForKids": bool(data.get("made_for_kids")),
            "containsSyntheticMedia": bool(data.get("contains_synthetic_media")),
            "embeddable": True,
        },
    }


class YouTube:
    def __init__(self, token: str, http: httpx.Client | None = None) -> None:
        self._token = token
        self._http = http or httpx.Client(timeout=TIMEOUT)

    def _auth(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._token}"}

    def _send(self, method: str, url: str, **kw: Any) -> httpx.Response:
        try:
            return self._http.request(method, url, **kw)
        except httpx.HTTPError as e:
            raise JobError("network", type(e).__name__) from None

    def start_session(self, meta: dict[str, Any], size: int) -> str:
        res = self._send(
            "POST",
            UPLOAD_URL,
            params={"uploadType": "resumable", "part": "snippet,status"},
            headers={**self._auth(), "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": str(size), "X-Upload-Content-Type": "video/mp4"},
            content=json.dumps(meta).encode(),
        )
        if res.status_code >= 500:  # once more
            res = self._send(
                "POST",
                UPLOAD_URL,
                params={"uploadType": "resumable", "part": "snippet,status"},
                headers={**self._auth(), "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": str(size), "X-Upload-Content-Type": "video/mp4"},
                content=json.dumps(meta).encode(),
            )
        if res.status_code != 200 or not res.headers.get("location"):
            raise JobError(error_code(res), f"videos.insert start {res.status_code}")
        return str(res.headers["location"])

    def _uploaded_up_to(self, session: str, size: int) -> int:
        """Asks YouTube how many bytes it has (after a 5xx). Returns the next byte to send."""
        res = self._send("PUT", session, headers={**self._auth(), "Content-Range": f"bytes */{size}", "Content-Length": "0"})
        if res.status_code == 308:
            rng = res.headers.get("range")
            return int(rng.split("-")[-1]) + 1 if rng else 0
        if res.status_code in (200, 201):
            return size
        raise JobError(error_code(res), f"videos.insert status {res.status_code}")

    def upload(self, session: str, path: Path, progress: Progress) -> dict[str, Any]:
        size = path.stat().st_size
        pos = 0
        retried = False
        with path.open("rb") as f:
            while True:
                f.seek(pos)
                piece = f.read(CHUNK)
                end = pos + len(piece) - 1
                res = self._send("PUT", session, headers={**self._auth(), "Content-Type": "video/mp4", "Content-Range": f"bytes {pos}-{end}/{size}"}, content=piece)
                if res.status_code in (200, 201):
                    progress(100.0)
                    return res.json()
                if res.status_code == 308:
                    rng = res.headers.get("range")
                    pos = int(rng.split("-")[-1]) + 1 if rng else 0
                    progress(100.0 * pos / max(1, size))
                    continue
                if res.status_code >= 500 and not retried:
                    retried = True
                    pos = self._uploaded_up_to(session, size)
                    continue
                raise JobError(error_code(res), f"videos.insert {res.status_code}")

    def set_thumbnail(self, video_id: str, path: Path, ext: str) -> bool:
        ctype = "image/png" if ext == "png" else "image/jpeg"
        body = path.read_bytes()
        for _ in range(2):
            res = self._send("POST", THUMB_URL, params={"videoId": video_id}, headers={**self._auth(), "Content-Type": ctype}, content=body)
            if res.status_code == 200:
                return True
            if res.status_code < 500:
                return False
        return False
