"""Downloads a photo from a free photo site or a pasted link (Phase 8).

- Only http(s) addresses on the open internet. Every address (and every redirect hop, at most 5, followed by hand)
  is checked: numeric host spellings (2130706433, 0x7f.1, 127.1) are read the way a network library would read them,
  names are resolved, and the download is refused if ANY address is not a public internet address (private, loopback,
  link-local, 100.64/10 shared space, cloud metadata, IPv4-mapped IPv6 of those...).
- The connection is pinned to the address that was checked, so a second DNS answer cannot switch it to an internal
  machine. The URL keeps its name, so the Host header and TLS SNI / certificate check stay correct.
- A size cap (60 MB for photos) is enforced while streaming.
- One quiet retry; a second failure ends the job with `download_failed` ("Could not download this photo.").
- A generic User-Agent with no personal details.
"""

from __future__ import annotations

import ipaddress
import re
import socket
import time
from pathlib import Path
from typing import Any, Callable, Iterable
from urllib.parse import urljoin, urlparse

import httpcore
import httpx

from ..common.errors import JobError

USER_AGENT = "studio-media-fetcher/1.0"
PHOTO_MAX_BYTES = 60 * 1024 * 1024
MAX_REDIRECTS = 5
BLOCKED_SUFFIXES = (".localhost", ".internal", ".local")

# Tests swap this for a client on a mock transport (recorded answers only, no live calls).
HTTP_FACTORY: Callable[[], httpx.Client] | None = None


def _system_resolve(host: str, port: int) -> list[str]:
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [str(i[4][0]) for i in infos]


# Tests swap this for a stub resolver (no live DNS).
RESOLVER: Callable[[str, int], list[str]] = _system_resolve

_NUM_PART = re.compile(r"^(0x[0-9a-f]*|0[0-7]*|[1-9][0-9]*)$", re.I)


def numeric_ipv4(host: str) -> ipaddress.IPv4Address | None | bool:
    """Reads a host the way inet_aton does (1–4 parts, decimal / octal / hex). Returns the address, None when the host
    is not numeric at all, or False when it looks numeric but is not a valid address (refused)."""
    h = host.rstrip(".")
    parts = h.split(".")
    if not 1 <= len(parts) <= 4 or not all(_NUM_PART.match(p) for p in parts):
        return None
    try:
        nums = [int(p, 16) if p.lower().startswith("0x") else (int(p, 8) if p.startswith("0") and len(p) > 1 else int(p or "0")) for p in parts]
    except ValueError:
        return False
    last_bits = 32 - 8 * (len(nums) - 1)
    if any(n > 255 for n in nums[:-1]) or nums[-1] >= 2**last_bits:
        return False
    value = 0
    for n in nums[:-1]:
        value = (value << 8) | n
    value = (value << last_bits) | nums[-1]
    return ipaddress.IPv4Address(value)


def _public(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address):
        mapped = ip.ipv4_mapped or ip.sixtofour
        if mapped is not None:
            ip = mapped
    return bool(ip.is_global) and not ip.is_multicast


def checked_addresses(url: str) -> tuple[str, int, list[str]] | None:
    """(host, port, public addresses) for a safe http(s) address, or None when it must be refused."""
    try:
        u = urlparse(url)
        port = u.port or (443 if u.scheme == "https" else 80)
    except ValueError:
        return None
    if u.scheme not in ("http", "https") or not u.hostname:
        return None
    host = u.hostname.lower().rstrip(".")
    if not host or host == "localhost" or host.endswith(BLOCKED_SUFFIXES):
        return None
    literal: ipaddress.IPv4Address | ipaddress.IPv6Address | None = None
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        num = numeric_ipv4(host)
        if num is False:
            return None
        literal = num or None
    if literal is not None:
        return (host, port, [str(literal)]) if _public(literal) else None
    try:
        found = RESOLVER(host, port)
    except (OSError, UnicodeError):
        return None
    addrs: list[str] = []
    for a in found:
        try:
            ip = ipaddress.ip_address(a.split("%", 1)[0])
        except ValueError:
            return None
        if not _public(ip):
            return None
        addrs.append(str(ip))
    return (host, port, addrs) if addrs else None


def safe_url(url: str) -> bool:
    return checked_addresses(url) is not None


class _PinnedBackend(httpcore.SyncBackend):
    """Connects only to addresses that passed the check, whatever DNS says at connect time."""

    def __init__(self) -> None:
        super().__init__()
        self.pins: dict[tuple[str, int], str] = {}

    def connect_tcp(self, host: str, port: int, timeout: float | None = None, local_address: str | None = None, socket_options: Iterable[Any] | None = None) -> httpcore.NetworkStream:
        ip = self.pins.get((host.lower().rstrip("."), port))
        if ip is None:
            raise httpcore.ConnectError("address was not checked")
        return super().connect_tcp(ip, port, timeout=timeout, local_address=local_address, socket_options=socket_options)


def _client() -> tuple[httpx.Client, _PinnedBackend | None]:
    if HTTP_FACTORY is not None:
        return HTTP_FACTORY(), None
    transport = httpx.HTTPTransport()
    backend = _PinnedBackend()
    transport._pool._network_backend = backend  # noqa: SLF001 - pin connections to checked addresses
    client = httpx.Client(transport=transport, follow_redirects=False, timeout=httpx.Timeout(60.0, connect=15.0), headers={"User-Agent": USER_AGENT})
    return client, backend


def api_client() -> httpx.Client:
    """For the fixed photo-search APIs (Commons, Openverse): no redirects followed."""
    if HTTP_FACTORY is not None:
        return HTTP_FACTORY()
    return httpx.Client(follow_redirects=False, timeout=httpx.Timeout(30.0, connect=15.0), headers={"User-Agent": USER_AGENT})


def _once(url: str, dest: Path, max_bytes: int) -> Path:
    http, backend = _client()
    with http:
        current = url
        for _hop in range(MAX_REDIRECTS + 1):
            checked = checked_addresses(current)
            if checked is None:
                raise JobError("bad_link", "not an http(s) address on the open internet")
            if backend is not None:
                host, port, addrs = checked
                backend.pins[(host, port)] = addrs[0]
            with http.stream("GET", current, headers={"User-Agent": USER_AGENT}, follow_redirects=False) as res:
                if res.status_code in (301, 302, 303, 307, 308):
                    loc = res.headers.get("location")
                    if not loc:
                        raise httpx.HTTPStatusError("redirect without an address", request=res.request, response=res)
                    current = urljoin(current, loc)
                    continue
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
        raise JobError("download_failed", "too many redirects")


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
