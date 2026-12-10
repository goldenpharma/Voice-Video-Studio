"""Phase 14 jobs — Shorts cutter.

- shorts.find  (cpu, free): the best 30–60 s moments of a finished video from its sentence timings and pauses.
"""

from __future__ import annotations

from typing import Any

from ..common.errors import JobError
from ..shorts import moments as mm


def _num(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def find(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    duration = _num(data.get("duration"))
    if duration <= 0:
        raise JobError("bad_input", "no video length")
    pauses = data.get("pauses") or []
    sentences = [s for s in (data.get("sentences") or []) if isinstance(s, dict)]
    if not sentences and data.get("words"):
        sentences = mm.sentences_from_words([w for w in data["words"] if isinstance(w, dict) and "s" in w and "e" in w], pauses)
    if not sentences:
        raise JobError("no_speech", "no timed sentences")
    count = max(1, min(10, int(_num(data.get("count"), 5))))
    ctx.progress(30, "Looking for good moments…", force=True)
    found = mm.find_moments(sentences, pauses, duration, [s for s in (data.get("scenes") or []) if isinstance(s, dict)], count)
    ctx.progress(95, "Looking for good moments…", force=True)
    return {
        "source_id": data.get("source_id"),
        "moments": found,
        "summary": f"{len(found)} moment{'s' if len(found) != 1 else ''} found." if found else "No clear 30–60 second moments.",
    }
