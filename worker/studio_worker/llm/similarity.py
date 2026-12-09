"""Similarity check (Phase 6, free): flags a script line that is too close to a competitor's line.

A pair is "too close" when the difflib ratio on normalised words is at least 0.72, or the two share a run of
6 or more identical words in a row (Assumed A6.4). Headings (# lines) are not spoken lines and are skipped.
"""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from typing import Any

RATIO = 0.72
RUN = 6
MIN_WORDS = 5

_SENT = re.compile(r"(?<=[.!?])\s+(?=[\"'“‘(\[]?[A-Z0-9])")


def words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.lower().replace("’", "'").replace("'", ""))


def sentences(text: str) -> list[str]:
    out: list[str] = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or re.match(r"^chapter\s+\d+", line, re.I):
            continue
        out.extend(s.strip() for s in _SENT.split(line) if s.strip())
    return out


def longest_run(a: list[str], b: list[str]) -> int:
    m = SequenceMatcher(None, a, b, autojunk=False).find_longest_match(0, len(a), 0, len(b))
    return m.size


def compare(script: str, transcripts: list[dict[str, Any]], *, ratio: float = RATIO, run: int = RUN) -> list[dict[str, Any]]:
    """Best close match per script line, script order. Each row: line, competitor_line, video_id, title, percent, run."""
    theirs: list[tuple[list[str], str, dict[str, Any]]] = []
    grams: dict[tuple[str, ...], set[int]] = {}
    for t in transcripts:
        for s in sentences(str(t.get("text") or "")):
            w = words(s)
            if len(w) < MIN_WORDS and len(w) < run:
                continue
            idx = len(theirs)
            theirs.append((w, s, t))
            for i in range(len(w) - run + 1):
                grams.setdefault(tuple(w[i : i + run]), set()).add(idx)

    rows: list[dict[str, Any]] = []
    for line_index, line in enumerate(sentences(script)):
        mine = words(line)
        if len(mine) < MIN_WORDS:
            continue
        # Candidates that share a 6-word run (found through the word grams) are always compared.
        shared: set[int] = set()
        for i in range(len(mine) - run + 1):
            shared |= grams.get(tuple(mine[i : i + run]), set())
        best: dict[str, Any] | None = None
        sm = SequenceMatcher(None, autojunk=False)
        sm.set_seq2(mine)
        for idx, (w, text, t) in enumerate(theirs):
            sm.set_seq1(w)
            if idx not in shared and (sm.real_quick_ratio() < ratio or sm.quick_ratio() < ratio):
                continue
            r = sm.ratio()
            longest = longest_run(mine, w) if idx in shared else 0
            if r < ratio and longest < run:
                continue
            score = max(r, 0.0)
            if best is None or score > best["_score"]:
                best = {
                    "line_index": line_index,
                    "line": line,
                    "competitor_line": text,
                    "video_id": str(t.get("video_id") or t.get("id") or ""),
                    "title": str(t.get("title") or ""),
                    "percent": round(r * 100),
                    "run": longest,
                    "_score": score,
                }
        if best:
            best.pop("_score")
            rows.append(best)
    return rows
