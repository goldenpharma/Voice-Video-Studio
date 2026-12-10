"""Subtitle cues from word timings, and the SRT file.

Rules (phase 5 plan): at most 76 characters per cue and 46 per line (two lines at most); cues are split at a
word (words are never reordered); a cue ends at the next cue's start or 0.3 s into the pause after its last word.
A cue never runs across the end of a sentence.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

MAX_CUE_CHARS = 76
MAX_LINE_CHARS = 46
PAUSE_TAIL = 0.3
MIN_CUE = 0.3


@dataclass
class Cue:
    start: float
    end: float
    words: list[dict[str, Any]]

    @property
    def text(self) -> str:
        return " ".join(str(w["w"]) for w in self.words)


def split_lines(words: list[str], max_line: int = MAX_LINE_CHARS) -> list[str]:
    """One line if it fits, else two lines split at the most even word break that keeps both within the limit."""
    text = " ".join(words)
    if len(text) <= max_line or len(words) < 2:
        return [text]
    best: tuple[int, int] | None = None
    for k in range(1, len(words)):
        a, b = " ".join(words[:k]), " ".join(words[k:])
        if len(a) <= max_line and len(b) <= max_line:
            score = abs(len(a) - len(b))
            if best is None or score < best[0]:
                best = (score, k)
    k = best[1] if best else max(1, len(words) // 2)
    return [" ".join(words[:k]), " ".join(words[k:])]


def _fits(words: list[str], max_chars: int, max_line: int) -> bool:
    text = " ".join(words)
    if len(text) > max_chars:
        return False
    lines = split_lines(words, max_line)
    return all(len(l) <= max_line for l in lines) or len(words) == 1


def make_cues(
    words: list[dict[str, Any]],
    max_chars: int = MAX_CUE_CHARS,
    max_line: int = MAX_LINE_CHARS,
    max_words: int | None = None,
    duration: float | None = None,
) -> list[Cue]:
    """Words [{w, s, e, i, new_cue}] → cues, in order."""
    groups: list[list[dict[str, Any]]] = []
    cur: list[dict[str, Any]] = []
    for w in words:
        if not str(w.get("w", "")).strip():
            continue
        new_sentence = bool(cur) and w.get("i") is not None and w.get("i") != cur[-1].get("i")
        too_many = max_words is not None and len(cur) >= max_words
        # Phase 12: a caption word fixed by hand can start a new caption ("new_cue").
        forced = bool(cur) and bool(w.get("new_cue"))
        if cur and (new_sentence or forced or too_many or not _fits([str(x["w"]) for x in cur + [w]], max_chars, max_line)):
            groups.append(cur)
            cur = []
        cur.append(w)
    if cur:
        groups.append(cur)
    cues: list[Cue] = []
    for k, g in enumerate(groups):
        start = float(g[0]["s"])
        tail = float(g[-1]["e"]) + PAUSE_TAIL
        nxt = float(groups[k + 1][0]["s"]) if k + 1 < len(groups) else None
        end = min(tail, nxt) if nxt is not None else tail
        if duration is not None:
            end = min(end, duration)
        if end - start < MIN_CUE:
            end = start + MIN_CUE if nxt is None else max(start + 0.01, min(start + MIN_CUE, nxt))
        cues.append(Cue(round(start, 3), round(end, 3), g))
    return cues


def _stamp(t: float) -> str:
    ms = int(round(max(0.0, t) * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def to_srt(cues: list[Cue], max_line: int = MAX_LINE_CHARS) -> str:
    out: list[str] = []
    for n, c in enumerate(cues, 1):
        lines = split_lines([str(w["w"]) for w in c.words], max_line)
        out.append(f"{n}\n{_stamp(c.start)} --> {_stamp(c.end)}\n" + "\n".join(lines) + "\n")
    return "\n".join(out)
