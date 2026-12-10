"""Content rules for generated text (conventions C10): whole-word, case-insensitive, with an allow-list.

Same rules as web/src/lib/content-rules.ts. Hits are reported, never silently removed.
"""

from __future__ import annotations

import re
from typing import Any

from .content_rules_data import ALLOW, CATEGORIES


def _phrase(term: str) -> str:
    return r"[\s-]+".join(re.escape(w) for w in re.split(r"[\s-]+", term.strip()))


def _wrap(src: str) -> re.Pattern[str]:
    return re.compile(rf"(?<![^\W_])(?:{src})(?![^\W_])", re.IGNORECASE)


_COMPILED = [
    (key, str(c["label"]), _wrap("|".join(_phrase(t) for t in sorted(c["terms"], key=len, reverse=True))))  # type: ignore[arg-type]
    for key, c in CATEGORIES.items()
]
_ALLOW = _wrap("|".join(_phrase(t) for t in sorted(ALLOW, key=len, reverse=True)))


def find_hits(text: str) -> list[dict[str, Any]]:
    if not text:
        return []
    allowed = [(m.start(), m.end()) for m in _ALLOW.finditer(text)]
    hits: list[dict[str, Any]] = []
    for key, label, rx in _COMPILED:
        for m in rx.finditer(text):
            if any(m.start() >= a and m.end() <= b for a, b in allowed):
                continue
            hits.append({"category": key, "label": label, "term": m.group(0), "start": m.start(), "end": m.end()})
    return sorted(hits, key=lambda h: (h["start"], -h["end"]))


def hits_by_line(text: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for i, line in enumerate(text.split("\n")):
        hits = find_hits(line)
        if hits:
            labels = list(dict.fromkeys(h["label"] for h in hits))
            out.append({"line": line.strip(), "line_index": i, "labels": labels})
    return out


def rules_sentence() -> str:
    """The content rules as one plain sentence for prompts."""
    labels = [str(c["label"]) for c in CATEGORIES.values()]
    return "Never include " + ", ".join(labels[:-1]) + " or " + labels[-1] + " in any title, angle or script line."
