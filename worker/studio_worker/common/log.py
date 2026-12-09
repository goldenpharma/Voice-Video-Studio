"""Worker logging. Logs show job id, type and timings only; anything that looks like a key is hidden.

The redacting filter sits on the handler, so it covers every logger (including httpx and uvicorn).
"""

from __future__ import annotations

import logging
import re

HIDDEN = "[hidden]"

# (pattern, keep the first group) — kept groups are the label ("token=") so the line still reads.
_PATTERNS: list[tuple[re.Pattern[str], bool]] = [
    (re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}"), False),
    (re.compile(r"(?i)\b(sk|pk|rk|xi|key|api|tok|secret)[-_][A-Za-z0-9._-]{8,}"), False),
    (re.compile(r"(?i)([?&](?:token|key|sig|signature|secret|apikey|api_key)=)[^&\s\"']+"), True),
    (re.compile(r"(?i)(\"?(?:sealed_keys|signature|secret|[a-z-]*api[-_]?key|password|token|x-studio-signature|authorization)\"?\s*[:=]\s*\"?)[^\s\",}]+"), True),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?"), False),  # JWTs
    (re.compile(r"\b[0-9a-fA-F]{32,}\b"), False),  # long hex (secrets, HMACs)
    (re.compile(r"[A-Za-z0-9+/_-]{40,}={0,2}"), False),  # long base64-like runs
]


def redact(text: str) -> str:
    out = text
    for pattern, keep in _PATTERNS:
        out = pattern.sub((lambda m: m.group(1) + HIDDEN) if keep else HIDDEN, out)
    return out


class RedactKeysFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:  # noqa: BLE001
            message = str(record.msg)
        record.msg = redact(message)
        record.args = None
        if record.exc_info:
            # Tracebacks can carry request bodies; keep only the exception type.
            exc_type = record.exc_info[0].__name__ if record.exc_info[0] else "Error"
            record.msg = f"{record.msg} ({exc_type})"
            record.exc_info = None
            record.exc_text = None
        return True


_configured = False


def setup_logging(level: int = logging.INFO) -> None:
    global _configured
    if _configured:
        return
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    handler.addFilter(RedactKeysFilter())
    root = logging.getLogger()
    for h in list(root.handlers):
        h.addFilter(RedactKeysFilter())
    root.addHandler(handler)
    root.setLevel(level)
    # httpx logs full URLs (signed links); keep it quiet.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    _configured = True


def get_logger(name: str = "dhamaka") -> logging.Logger:
    return logging.getLogger(name)
