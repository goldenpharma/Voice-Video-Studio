"""Downloads a photo from a free photo site or a pasted link (Phase 8).

- Only http(s) addresses; local and private network addresses are refused.
- A size cap (60 MB for photos) is enforced while streaming.
- One quiet retry; a second failure ends the job with `download_failed` ("Could not download this photo.").
- A generic User-Agent with no personal details.
"""

from __future__ import annotations

import ipaddress
import time
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse

import httpx

from ..common.errors import JobError

USER_AGENT = "studio-media-fetcher/1.0"
PHOTO_MAX_BYTES = 60 * 1024 * 1024

# Tests swap this for a client on a mock transport (recorded answers only, no live calls).
HTTP_FACTORY: Callable[[], httpx.Client] | None = None


def _client() -> httpx.Client:
    if HTTP_FACTORY is not None:
        return HTTP_FACTORY()
    return httpx.Client(follow_redirects=True, timeout=httpx.Timeout(60.0, connect=15.0), headers={"User-Agent": USER_AGENT})


def safe_url(url: str) -> bool:
    try:
        u = urlparse(url)
    except ValueError:
        return False
    if u.scheme not in ("http", "https") or not u.hostname:
        return False
    host = u.hostname.lower()
    if host in ("localhost",) or host.endswith(".localhost") or host.endswith(".internal") or host.endswith(".local"):
        return False
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return True
    return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified)


def _once(url: str, dest: Path, max_bytes: int) -> Path:
    with _client() as http:
        with http.stream("GET", url, headers={"User-Agent": USER_AGENT}) as res:
            if res.status_code >= 400:
                raise httpx.HTTPStatusError(f"answered {res.status_code}", request=res.request, response=res)
            length = res.headers.get("content-length")
            if length and length.isdigit() and int(length) > max_bytes:
                raise JobError("too_large", "file is over the size cap")
            got = 0
            with dest.open("wb") as fh:
                for chunk in res.iter_bytes():
                    got += len(chunk)
                    if got > max_bytes:
                        raise JobError("too_large", "file is over the size cap")
                    fh.write(chunk)
    return dest


def fetch(url: str, dest: Path, max_bytes: int = PHOTO_MAX_BYTES, retry_wait: float = 1.0) -> Path:
    if not safe_url(url):
        raise JobError("bad_link", "not an http(s) address on the open internet")
    last = ""
    for attempt in (1, 2):
        try:
            return _once(url, dest, max_bytes)
        except JobError:
            raise
        except (httpx.HTTPError, OSError) as e:  # noqa: PERF203 - two tries only
            last = type(e).__name__
            if attempt == 1:
                time.sleep(retry_wait)
    raise JobError("download_failed", f"download failed twice ({last})")
