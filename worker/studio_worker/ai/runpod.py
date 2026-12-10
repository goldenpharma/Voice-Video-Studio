"""RunPod public endpoints (Phase 11): `POST https://api.runpod.ai/v2/<endpoint>/run`, then poll `/status/<id>`.
The key goes in the `Authorization` header and nowhere else.

Default endpoints (owner-editable in Settings, Assumed A11.2): pictures `black-forest-labs-flux-1-schnell` at 1344×768;
clips `wan-2-2-t2v-720` (text to video) and `wan-2-2-i2v-720` (from a start picture). Pictures poll up to 2 minutes,
clips up to 10 minutes. The output is a link (image_url / video_url / result) or base64 data; `cost` is read when the
endpoint reports it. Tests drive this with recorded answers on a mock transport — never a live call.
"""

from __future__ import annotations

import base64
import time
from pathlib import Path
from typing import Any, Callable

import httpx

from ..common.errors import JobError
from .base import Generated, Usage

API = "https://api.runpod.ai/v2"
DEFAULTS = {"image": "black-forest-labs-flux-1-schnell", "t2v": "wan-2-2-t2v-720", "i2v": "wan-2-2-i2v-720"}
IMAGE_TIMEOUT = 120.0
VIDEO_TIMEOUT = 600.0
REFUSAL_WORDS = ("nsfw", "safety", "content policy", "moderation", "not allowed", "inappropriate", "blocked")

# Tests swap these (recorded answers on a mock transport, a fake clock).
HTTP_FACTORY: Callable[[], httpx.Client] | None = None
SLEEP: Callable[[float], None] = time.sleep
NOW: Callable[[], float] = time.monotonic


def _client() -> httpx.Client:
    return HTTP_FACTORY() if HTTP_FACTORY is not None else httpx.Client(timeout=httpx.Timeout(60.0, connect=15.0))


def _check(res: httpx.Response) -> None:
    code = res.status_code
    if code < 400:
        return
    if code in (401, 403):
        raise JobError("bad_key", f"RunPod refused the key ({code})")
    if code == 402:
        raise JobError("provider_quota", "RunPod account is out of credit")
    if code in (400, 422):
        text = ""
        try:
            text = res.text.lower()[:2000]
        except Exception:  # noqa: BLE001
            text = ""
        if any(w in text for w in REFUSAL_WORDS):
            raise JobError("provider_refused", "RunPod refused the prompt")
        raise JobError("bad_input", f"RunPod did not accept the request ({code})")
    raise JobError("provider_unreachable", f"RunPod answered {code}")


def _call(http: httpx.Client, method: str, url: str, **kw: Any) -> dict[str, Any]:
    try:
        res = http.request(method, url, **kw)
    except (httpx.TimeoutException, httpx.NetworkError) as exc:
        raise JobError("provider_unreachable", "RunPod did not answer") from exc
    _check(res)
    try:
        data = res.json()
    except ValueError as exc:
        raise JobError("provider_unreachable", "RunPod sent an unreadable answer") from exc
    return data if isinstance(data, dict) else {}


def _find_media(output: Any, keys: tuple[str, ...]) -> str | None:
    """A link or base64 string from the endpoint's output, wherever it put it."""
    if isinstance(output, str):
        return output
    if isinstance(output, list) and output:
        return _find_media(output[0], keys)
    if isinstance(output, dict):
        for k in keys:
            v = output.get(k)
            if isinstance(v, str) and v:
                return v
            if isinstance(v, (list, dict)):
                found = _find_media(v, keys)
                if found:
                    return found
    return None


def _cost(output: Any) -> float | None:
    if isinstance(output, dict):
        for k in ("cost", "cost_usd"):
            v = output.get(k)
            if isinstance(v, (int, float)) and v >= 0:
                return float(v)
    return None


class RunPodAdapter:
    name = "runpod"

    def __init__(self, key: str, endpoints: dict[str, str] | None = None) -> None:
        if not key:
            raise JobError("missing_key", "runpod_api_key was not sent with this job")
        self._key = key
        e = endpoints or {}
        self.endpoints = {k: str(e.get(k) or v) for k, v in DEFAULTS.items()}

    def __repr__(self) -> str:  # never shows the key
        return f"RunPodAdapter(endpoints={self.endpoints!r})"

    def price_key(self, kind: str) -> str:
        return "runpod.image" if kind == "picture" else "runpod.video_second"

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"}

    def _run(self, endpoint: str, payload: dict[str, Any], timeout: float, every: float) -> dict[str, Any]:
        """Submits and polls until COMPLETED; returns the endpoint's `output`."""
        with _client() as http:
            sub = _call(http, "POST", f"{API}/{endpoint}/run", headers=self._headers(), json={"input": payload})
            job = str(sub.get("id") or "")
            if not job:
                raise JobError("provider_unreachable", "RunPod did not give a job id")
            # From here RunPod has accepted (and may charge for) the job: nothing below may be sent again, so a failure
            # after this point never uses `provider_unreachable` (the only code the job retries).
            try:
                return self._poll(http, endpoint, job, sub, timeout, every)
            except JobError as e:
                if e.code == "provider_unreachable":
                    raise JobError("provider_failed", "RunPod stopped answering after it took the job") from e
                raise

    def _poll(self, http: httpx.Client, endpoint: str, job: str, sub: dict[str, Any], timeout: float, every: float) -> dict[str, Any]:
        status = sub
        start = NOW()
        while True:
            state = str(status.get("status") or "").upper()
            if state == "COMPLETED":
                return status.get("output") if isinstance(status.get("output"), dict) else {"result": status.get("output")}
            if state in ("FAILED", "CANCELLED", "TIMED_OUT"):
                err = str(status.get("error") or "").lower()
                if any(w in err for w in REFUSAL_WORDS):
                    raise JobError("provider_refused", "RunPod refused the prompt")
                raise JobError("provider_failed", f"RunPod job ended {state.lower()}")
            if NOW() - start > timeout:
                try:
                    http.post(f"{API}/{endpoint}/cancel/{job}", headers=self._headers())
                except Exception:  # noqa: BLE001 - best effort
                    pass
                raise JobError("provider_timeout", "RunPod took too long")
            SLEEP(every)
            status = _call(http, "GET", f"{API}/{endpoint}/status/{job}", headers=self._headers())

    def _fetch(self, ref: str) -> bytes:
        if ref.startswith(("http://", "https://")):
            with _client() as http:
                try:
                    res = http.get(ref)
                except (httpx.TimeoutException, httpx.NetworkError) as exc:
                    raise JobError("provider_failed", "could not download the result") from exc
                if res.status_code >= 400:
                    raise JobError("provider_failed", "could not download the result")
                return res.content
        data = ref.split(",", 1)[1] if ref.startswith("data:") else ref
        try:
            return base64.b64decode(data, validate=False)
        except ValueError as exc:
            raise JobError("provider_failed", "unreadable result") from exc

    def generate_image(self, prompt: str, width: int, height: int, seed: int | None) -> Generated:
        payload: dict[str, Any] = {"prompt": prompt, "width": int(width), "height": int(height), "num_inference_steps": 4, "image_format": "png"}
        if seed is not None:
            payload["seed"] = int(seed)
        out = self._run(self.endpoints["image"], payload, IMAGE_TIMEOUT, 2.0)
        ref = _find_media(out, ("image_url", "image", "images", "url", "result", "output"))
        if not ref:
            raise JobError("provider_failed", "RunPod sent no picture")
        return Generated(self._fetch(ref), "png", Usage(self.endpoints["image"], cost_usd=_cost(out)))

    def generate_video(self, prompt: str, seconds: float, start_image: Path | None, seed: int | None) -> Generated:
        payload: dict[str, Any] = {"prompt": prompt, "size": "1280*720", "duration": int(round(seconds))}
        if seed is not None:
            payload["seed"] = int(seed)
        endpoint = self.endpoints["t2v"]
        if start_image is not None:
            endpoint = self.endpoints["i2v"]
            payload["image"] = "data:image/png;base64," + base64.b64encode(Path(start_image).read_bytes()).decode("ascii")
        out = self._run(endpoint, payload, VIDEO_TIMEOUT, 5.0)
        ref = _find_media(out, ("video_url", "video", "url", "result", "output"))
        if not ref:
            raise JobError("provider_failed", "RunPod sent no clip")
        return Generated(self._fetch(ref), "mp4", Usage(endpoint, cost_usd=_cost(out), seconds=float(seconds)))

    def check(self) -> dict[str, Any]:
        """Settings → RunPod → Test (free): the picture endpoint's health. Says whether the key works."""
        with _client() as http:
            data = _call(http, "GET", f"{API}/{self.endpoints['image']}/health", headers=self._headers())
        workers = data.get("workers") if isinstance(data.get("workers"), dict) else {}
        return {"ok": True, "endpoint": self.endpoints["image"], "workers_ready": int(workers.get("ready") or workers.get("idle") or 0)}
