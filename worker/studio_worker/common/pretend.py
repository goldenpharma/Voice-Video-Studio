"""Pretend mode for one job (the owner's Self-test with "Use pretend services" on, Phase 17).

A job sent with `"pretend": true` in its input runs with every paid or keyed service swapped for its mock — voices,
Claude, AI pictures and clips, music — exactly as the *_MOCK=1 switches do for the whole worker, but only for that
job. `heard_text` (the spoken script) lets the mock speech check "hear" the real words of the test script.
Nothing here ever spends money or reads a key.
"""

from __future__ import annotations

import contextvars
from contextlib import contextmanager
from typing import Any, Iterator

_ON: contextvars.ContextVar[bool] = contextvars.ContextVar("pretend_on", default=False)
_HEARD: contextvars.ContextVar[list[str] | None] = contextvars.ContextVar("pretend_heard", default=None)


def on() -> bool:
    return _ON.get()


def heard_words() -> list[str] | None:
    return _HEARD.get()


@contextmanager
def job(data: dict[str, Any]) -> Iterator[None]:
    """Sets pretend mode (and the words the mock check hears) for the job's thread while its handler runs."""
    flag = data.get("pretend") is True
    text = data.get("heard_text") if flag else None
    words = str(text).split() if isinstance(text, str) and text.strip() else None
    t1 = _ON.set(flag)
    t2 = _HEARD.set(words)
    try:
        yield
    finally:
        _ON.reset(t1)
        _HEARD.reset(t2)
