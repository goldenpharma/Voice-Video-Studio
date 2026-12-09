"""Signing and sealing shared with the web app (web/src/lib/worker-protocol.ts).

Both sides must give the same answers for shared/protocol-vectors.json.

- Keys: K_sign = HKDF-SHA256(S, info="dhamaka-sign"), K_seal = HKDF-SHA256(S, info="dhamaka-seal"),
  32 bytes each, no salt. S is the shared secret exactly as pasted (trimmed), as UTF-8 bytes.
- Signature: hex HMAC-SHA256(K_sign, timestamp + "." + raw body). Refused when the time differs by
  more than 300 seconds or the signature is wrong (constant-time compare).
- Sealed keys: base64(iv[12] || ciphertext || tag[16]), AES-256-GCM with K_seal, the job id as
  associated data, so sealed keys only open for the job they were sent with.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from dataclasses import dataclass

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

MAX_SKEW_SECONDS = 300
HEADER_TIMESTAMP = "X-Studio-Timestamp"
HEADER_SIGNATURE = "X-Studio-Signature"


@dataclass(frozen=True)
class Keys:
    sign: bytes
    seal: bytes


def _hkdf(secret: bytes, info: bytes) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=info).derive(secret)


def derive_keys(shared_secret: str) -> Keys:
    s = shared_secret.strip().encode("utf-8")
    if not s:
        raise ValueError("empty shared secret")
    return Keys(sign=_hkdf(s, b"dhamaka-sign"), seal=_hkdf(s, b"dhamaka-seal"))


def _as_bytes(body: bytes | str) -> bytes:
    return body.encode("utf-8") if isinstance(body, str) else body


def sign(k_sign: bytes, timestamp: int | str, body: bytes | str) -> str:
    msg = str(timestamp).encode("ascii") + b"." + _as_bytes(body)
    return hmac.new(k_sign, msg, hashlib.sha256).hexdigest()


def signed_headers(k_sign: bytes, body: bytes | str, now: float | None = None) -> dict[str, str]:
    ts = str(int(now if now is not None else time.time()))
    return {HEADER_TIMESTAMP: ts, HEADER_SIGNATURE: sign(k_sign, ts, body), "Content-Type": "application/json"}


def verify(k_sign: bytes, timestamp: str | None, signature: str | None, body: bytes | str, now: float | None = None) -> str | None:
    """None when good, else a reason: 'missing', 'old_timestamp' or 'bad_signature'."""
    if not timestamp or not signature:
        return "missing"
    try:
        ts = int(timestamp)
    except ValueError:
        return "bad_signature"
    current = int(now if now is not None else time.time())
    if abs(current - ts) > MAX_SKEW_SECONDS:
        return "old_timestamp"
    expected = sign(k_sign, timestamp, body)
    if not hmac.compare_digest(expected.encode("ascii"), signature.strip().lower().encode("ascii", "replace")):
        return "bad_signature"
    return None


def seal(k_seal: bytes, job_id: str, payload: dict, iv: bytes | None = None) -> str:
    nonce = iv if iv is not None else os.urandom(12)
    plain = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    ct = AESGCM(k_seal).encrypt(nonce, plain, job_id.encode("utf-8"))
    return base64.b64encode(nonce + ct).decode("ascii")


def unseal(k_seal: bytes, job_id: str, sealed: str | None) -> dict:
    """Opens the sealed keys. Raises ValueError when they do not open (wrong secret or wrong job)."""
    if not sealed:
        return {}
    try:
        raw = base64.b64decode(sealed)
        plain = AESGCM(k_seal).decrypt(raw[:12], raw[12:], job_id.encode("utf-8"))
        data = json.loads(plain)
    except Exception as exc:  # noqa: BLE001 - one plain reason, never the payload
        raise ValueError("sealed keys could not be opened") from exc
    if not isinstance(data, dict):
        raise ValueError("sealed keys are not an object")
    return data
