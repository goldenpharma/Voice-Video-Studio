"""Shared HTTP bits for the paid voice services. Plain httpx REST calls (conventions C2).

Errors are turned into short codes; response bodies and keys are never put in the error detail or logs.
"""

from __future__ import annotations

import httpx

from ..common.errors import JobError

TIMEOUT = httpx.Timeout(90.0, connect=15.0)


def client() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT)


def raise_for(res: httpx.Response, service: str) -> None:
    """Maps a voice service answer to a job error code (see web/src/lib/job-errors.ts)."""
    code = res.status_code
    if code < 400:
        return
    text = ""
    try:
        text = res.text.lower()[:2000]
    except Exception:  # noqa: BLE001
        text = ""
    if code in (401, 403):
        raise JobError("bad_key", f"{service} refused the key ({code})")
    if code == 402 or "quota" in text or "credits" in text or "insufficient" in text:
        raise JobError("provider_quota", f"{service} account is out of credit ({code})")
    if code == 429 or code >= 500:
        raise JobError("provider_5xx", f"{service} answered {code}")
    raise JobError("bad_input", f"{service} did not accept the request ({code})")


def post(http: httpx.Client, url: str, service: str, **kw: object) -> httpx.Response:
    try:
        res = http.post(url, **kw)  # type: ignore[arg-type]
    except (httpx.TimeoutException, httpx.NetworkError) as exc:
        raise JobError("provider_5xx", f"{service} did not answer") from exc
    raise_for(res, service)
    return res


def get(http: httpx.Client, url: str, service: str, **kw: object) -> httpx.Response:
    try:
        res = http.get(url, **kw)  # type: ignore[arg-type]
    except (httpx.TimeoutException, httpx.NetworkError) as exc:
        raise JobError("provider_5xx", f"{service} did not answer") from exc
    raise_for(res, service)
    return res
