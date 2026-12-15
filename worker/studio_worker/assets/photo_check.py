"""G3, 15/12/2026: Gemini looks at a photo before "Find photos for all" picks it.

Three questions, answered as JSON: does the photo really show the scene's subject (the named phone, not another
one), is there a real, recognisable person in it, and is there a watermark or text stamped over it. A photo that
fails any of them is never auto-picked; the reason is said on the scene.

The Google key travels only inside the sealed job request; it is sent in a header (never in the address) and never
put in an error, a log or the result. Plain httpx REST call (conventions C2).
"""

from __future__ import annotations

import base64
import io
import json
from dataclasses import dataclass
from typing import Any

import httpx
from PIL import Image

from ..common.errors import JobError

URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
TIMEOUT = httpx.Timeout(60.0, connect=15.0)
# The photo is shrunk before it is sent: enough to see the product and any face, few tokens.
SEND_MAX_SIDE = 768

PROMPT = """You check one photo for a faceless YouTube documentary. The scene needs a real photo of: "{words}".
Answer three questions about the photo:
1. shows_subject: does the photo clearly show that thing (the same product and model when one is named, not a
   different model or a different thing)? Accessories, boxes or adverts of it count only if the words ask for them.
2. real_person: is a real, identifiable human in it (a photo of an actual person whose face can be seen)? Drawings,
   statues, mannequins, tiny far-away figures, hands alone and faces too blurred to recognise do not count.
3. watermark: is there a watermark, stamped logo or large text laid over the photo that is not part of the thing
   itself?
In "note", say in at most 12 plain words what the photo shows."""

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "shows_subject": {"type": "BOOLEAN"},
        "real_person": {"type": "BOOLEAN"},
        "watermark": {"type": "BOOLEAN"},
        "note": {"type": "STRING"},
    },
    "required": ["shows_subject", "real_person", "watermark", "note"],
}


@dataclass
class Verdict:
    ok: bool
    why: str
    tokens_in: int
    tokens_out: int


@dataclass
class Prices:
    in_usd_per_mtok: float
    out_usd_per_mtok: float

    def usd(self, tokens_in: int, tokens_out: int) -> float:
        return tokens_in * self.in_usd_per_mtok / 1_000_000 + tokens_out * self.out_usd_per_mtok / 1_000_000


def client() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT)


def _jpeg(im: Image.Image) -> str:
    small = im.convert("RGB")
    small.thumbnail((SEND_MAX_SIDE, SEND_MAX_SIDE))
    buf = io.BytesIO()
    small.save(buf, "JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii")


# A4: Google's JSON error is read for these known words only (error.status and error.details[].reason). Nothing
# else from the body is ever copied into a message, a log or the result.
KNOWN_STATUSES = frozenset(
    {"PERMISSION_DENIED", "INVALID_ARGUMENT", "UNAUTHENTICATED", "RESOURCE_EXHAUSTED", "NOT_FOUND", "FAILED_PRECONDITION", "UNAVAILABLE", "INTERNAL"}
)
KNOWN_REASONS = frozenset(
    {
        "API_KEY_SERVICE_BLOCKED",
        "API_KEY_HTTP_REFERRER_BLOCKED",
        "API_KEY_IP_ADDRESS_BLOCKED",
        "API_KEY_ANDROID_APP_BLOCKED",
        "API_KEY_IOS_APP_BLOCKED",
        "SERVICE_DISABLED",
        "API_KEY_INVALID",
        "API_KEY_EXPIRED",
        "CONSUMER_SUSPENDED",
        "BILLING_DISABLED",
        "RATE_LIMIT_EXCEEDED",
        "RESOURCE_EXHAUSTED",
    }
)

CREDENTIALS = "In Google Cloud → APIs & Services → Credentials → this key"
OR_GEMINI_KEY = "or add a separate Gemini key (from Google AI Studio) in Settings → Keys"

# code, plain words with the exact fix. The codes are the ones _GeminiCheck treats as "Gemini cannot run".
REASON_TEXT: dict[str, tuple[str, str]] = {
    "API_KEY_SERVICE_BLOCKED": (
        "key_limited",
        f"Your Google key is limited to some Google services. {CREDENTIALS} → API restrictions, add 'Generative Language API', {OR_GEMINI_KEY}",
    ),
    "API_KEY_HTTP_REFERRER_BLOCKED": (
        "key_limited",
        f"Your Google key only works from certain websites. {CREDENTIALS} → Application restrictions, choose None, {OR_GEMINI_KEY}",
    ),
    "API_KEY_IP_ADDRESS_BLOCKED": (
        "key_limited",
        f"Your Google key only works from certain IP addresses, and the studio's worker has no fixed address. {CREDENTIALS} → Application restrictions, choose None, {OR_GEMINI_KEY}",
    ),
    "API_KEY_ANDROID_APP_BLOCKED": (
        "key_limited",
        f"Your Google key only works from certain apps. {CREDENTIALS} → Application restrictions, choose None, {OR_GEMINI_KEY}",
    ),
    "API_KEY_IOS_APP_BLOCKED": (
        "key_limited",
        f"Your Google key only works from certain apps. {CREDENTIALS} → Application restrictions, choose None, {OR_GEMINI_KEY}",
    ),
    "SERVICE_DISABLED": (
        "gemini_off",
        f"Gemini is switched off for this key's project. In Google Cloud → APIs & Services → Library, turn on 'Generative Language API' for that project, {OR_GEMINI_KEY}",
    ),
    "API_KEY_INVALID": ("bad_key", "Google says this key is not valid. Copy it again and save it in Settings → Keys"),
    "API_KEY_EXPIRED": ("bad_key", "Google says this key has expired. Make a new key and save it in Settings → Keys"),
    "CONSUMER_SUSPENDED": ("bad_key", f"Google has suspended this key's project. Check the project in Google Cloud, {OR_GEMINI_KEY}"),
    "BILLING_DISABLED": ("gemini_off", f"Billing is switched off for this key's project, so Gemini will not answer. Turn billing on in Google Cloud, {OR_GEMINI_KEY}"),
}
PERMISSION_TEXT = (
    "bad_key",
    f"Google refused this key for Gemini (permission denied). Check that 'Generative Language API' is turned on for the key's project and allowed for the key ({CREDENTIALS} → API restrictions), {OR_GEMINI_KEY}",
)
REFUSED_403_TEXT = (
    "bad_key",
    f"Google refused this key for Gemini (403). Check that 'Generative Language API' is allowed for the key ({CREDENTIALS} → API restrictions), {OR_GEMINI_KEY}",
)


def google_error(res: httpx.Response) -> tuple[str, str]:
    """(status, reason) from Google's JSON error, each kept only when it is a known word, else ""."""
    try:
        data = res.json()
    except Exception:  # noqa: BLE001
        return "", ""
    err = data.get("error") if isinstance(data, dict) else None
    if not isinstance(err, dict):
        return "", ""
    status = err.get("status")
    status = status if isinstance(status, str) and status in KNOWN_STATUSES else ""
    reason = ""
    for d in err.get("details") or []:
        r = d.get("reason") if isinstance(d, dict) else None
        if isinstance(r, str) and r in KNOWN_REASONS:
            reason = r
            break
    if not reason:
        # Older answers say only "API key not valid" in the message: read for that one phrase, never copy it.
        msg = err.get("message")
        if isinstance(msg, str) and "api key not valid" in msg.lower():
            reason = "API_KEY_INVALID"
    return status, reason


def _raise_for(res: httpx.Response, model: str) -> None:
    """Plain reasons for the owner, each with the exact fix. The body is read only for known words, never copied."""
    code = res.status_code
    if code < 400:
        return
    status, reason = google_error(res)
    if reason in REASON_TEXT:
        c, why = REASON_TEXT[reason]
        raise JobError(c, why)
    if reason in ("RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED") or status == "RESOURCE_EXHAUSTED" or code == 429:
        raise JobError("provider_quota", "Gemini's limit was reached")
    if code == 401 or status == "UNAUTHENTICATED":
        raise JobError(*REASON_TEXT["API_KEY_INVALID"])
    if code == 403 and status == "PERMISSION_DENIED":
        raise JobError(*PERMISSION_TEXT)
    if code == 403:
        raise JobError(*REFUSED_403_TEXT)
    if code == 404:
        raise JobError("bad_model", f'Google does not know the model "{model}"')
    if code >= 500:
        raise JobError("provider_5xx", f"Gemini answered {code}")
    raise JobError("bad_input", f"Gemini did not accept the request ({code})")


def for_own_key(detail: str) -> str:
    """The same words for the separate Gemini key: it is "your Gemini key", and adding one is no longer the fix."""
    return detail.replace("Your Google key", "Your Gemini key").replace(f", {OR_GEMINI_KEY}", "")


def check(im: Image.Image, words: str, key: str, model: str, http: httpx.Client, own_key: bool = False) -> Verdict:
    """Asks Gemini about one photo. Raises JobError when Gemini cannot be asked; a Verdict otherwise.
    own_key: the key is the separate Gemini key (A4), so the fix is worded for it."""
    gen: dict[str, Any] = {"temperature": 0, "responseMimeType": "application/json", "responseSchema": SCHEMA, "maxOutputTokens": 300}
    if model.startswith("gemini-2.5-flash"):
        gen["thinkingConfig"] = {"thinkingBudget": 0}  # a yes/no look needs no long thinking (and thinking is billed)
    body = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inline_data": {"mime_type": "image/jpeg", "data": _jpeg(im)}},
                    {"text": PROMPT.format(words=words.replace('"', "'")[:200])},
                ],
            }
        ],
        "generationConfig": gen,
    }
    try:
        res = http.post(URL.format(model=model), headers={"x-goog-api-key": key}, json=body)
    except (httpx.TimeoutException, httpx.NetworkError) as exc:
        raise JobError("provider_5xx", "Gemini did not answer") from exc
    try:
        _raise_for(res, model)
    except JobError as e:
        if own_key:
            raise JobError(e.code, for_own_key(e.detail)) from None
        raise
    data = res.json() or {}
    meta = data.get("usageMetadata") or {}
    t_in = int(meta.get("promptTokenCount") or 0)
    t_out = int(meta.get("candidatesTokenCount") or 0) + int(meta.get("thoughtsTokenCount") or 0)
    try:
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        ans = json.loads(text)
    except (KeyError, IndexError, TypeError, ValueError):
        block = (data.get("promptFeedback") or {}).get("blockReason")
        why = "Gemini would not look at this photo" if block else "Gemini's answer could not be read"
        return Verdict(False, why, t_in, t_out)
    note = str(ans.get("note") or "").strip().rstrip(".")[:120]
    seen = f" (it shows: {note})" if note else ""
    if ans.get("real_person") is True:
        return Verdict(False, f"Gemini saw a real, recognisable person{seen}", t_in, t_out)
    if ans.get("shows_subject") is not True:
        return Verdict(False, f'Gemini says it does not show "{words}"{seen}', t_in, t_out)
    if ans.get("watermark") is True:
        return Verdict(False, f"Gemini saw a watermark or text over it{seen}", t_in, t_out)
    return Verdict(True, "", t_in, t_out)
