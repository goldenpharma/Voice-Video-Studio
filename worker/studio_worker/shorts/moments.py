"""Finding Shorts moments (Phase 14, job `shorts.find`, free). Pure Python; mirrored in web/src/lib/shorts-core.ts for the
cut-point snapping (shared/shorts-vectors.json keeps the two the same).

Cut points (rule 17 — every cut lands on a pause in the voice):
- a Short STARTS inside a pause, LEAD seconds before the speech comes back (or at the pause's start if it is shorter);
- a Short ENDS inside a pause, TAIL seconds after the speech stops (or at the pause's end if it is shorter);
- the very start and end of the video also count.

Candidate windows start at a chapter start or at a sentence that follows a pause of at least 0.5 s, and end at a
sentence end followed by a pause of at least 0.4 s, 30–60 s long. Score (0–100):
  hook (question / number / contrast word: +25 each, at most 40) + stands on its own (+20) + ending (last sentence of
  ≤ 14 words, or a chapter end: +15) + pace near the video's average (+10) + ≥ 6 scenes for built videos (+15).
Overlapping windows: the higher score is kept.
"""

from __future__ import annotations

import re
from typing import Any

LEAD = 0.25
TAIL = 0.3
MIN_LEN, MAX_LEN = 30.0, 60.0
HARD_MIN, HARD_MAX = 15.0, 60.0
START_PAUSE = 0.5
END_PAUSE = 0.4
EDGE = 0.05
TITLE_MAX = 60

NUMBER_WORDS = {
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "twenty", "thirty",
    "forty", "fifty", "hundred", "hundreds", "thousand", "thousands", "million", "millions", "billion", "billions", "percent", "half",
}
CONTRAST = ("but", "yet", "until", "except", "however", "instead", "although")
CONNECTORS = {
    "it", "its", "it's", "they", "them", "their", "this", "that", "these", "those", "he", "she", "his", "her", "so", "and", "but",
    "or", "then", "also", "because", "which", "there", "here", "still", "anyway",
}


def r3(x: float) -> float:
    return round(float(x) + 0.0, 3)


def start_cut(a: float, b: float) -> float:
    return r3(max(a, b - LEAD))


def end_cut(a: float, b: float) -> float:
    return r3(min(b, a + TAIL))


def _pauses(pauses: list[Any]) -> list[tuple[float, float]]:
    out = []
    for p in pauses or []:
        try:
            a, b = (float(p[0]), float(p[1])) if isinstance(p, (list, tuple)) else (float(p["s"]), float(p["e"]))
        except (KeyError, TypeError, ValueError, IndexError):
            continue
        if b > a:
            out.append((a, b))
    return sorted(out)


def start_points(pauses: list[Any], duration: float) -> list[float]:
    """Every place a Short may start: the video's start and LEAD before the speech in each pause."""
    pts = {0.0} | {start_cut(a, b) for a, b in _pauses(pauses) if a < duration}
    return sorted(p for p in pts if 0 <= p < duration)


def end_points(pauses: list[Any], duration: float) -> list[float]:
    pts = {r3(duration)} | {end_cut(a, b) for a, b in _pauses(pauses) if b > 0}
    return sorted(p for p in pts if 0 < p <= duration)


def snap(t: float, points: list[float]) -> float | None:
    if not points:
        return None
    return min(points, key=lambda p: (abs(p - t), p))


def snap_start(t: float, pauses: list[Any], duration: float) -> float | None:
    return snap(t, start_points(pauses, duration))


def snap_end(t: float, pauses: list[Any], duration: float) -> float | None:
    return snap(t, end_points(pauses, duration))


def on_pause(t: float, pauses: list[Any], duration: float, slack: float = 0.002) -> bool:
    """True if t is the video's start/end or inside a pause."""
    if t <= slack or t >= duration - slack:
        return True
    return any(a - slack <= t <= b + slack for a, b in _pauses(pauses))


# ---------------------------------------------------------------- sentences


def _tokens(text: str) -> list[str]:
    return [w for w in re.split(r"\s+", text.strip()) if w]


def _norm(w: str) -> str:
    return re.sub(r"[^\w']+", "", w.lower())


def sentences_from_words(words: list[dict[str, Any]], pauses: list[Any] | None = None, split_pause: float = 1.2) -> list[dict[str, Any]]:
    """Sentences for a source that has only words (an Edit-by-text export): split at . ? ! and at long pauses."""
    out: list[dict[str, Any]] = []
    cur: list[dict[str, Any]] = []
    gaps = _pauses(pauses or [])
    for k, w in enumerate(words):
        cur.append(w)
        nxt = words[k + 1] if k + 1 < len(words) else None
        long_gap = bool(nxt) and any(a <= float(w["e"]) + EDGE and b >= float(nxt["s"]) - EDGE and b - a >= split_pause for a, b in gaps)
        if nxt is None or re.search(r"[.?!][\"')\]]*$", str(w["w"])) or long_gap:
            out.append({"text": " ".join(str(x["w"]) for x in cur), "t0": r3(cur[0]["s"]), "t1": r3(cur[-1]["e"])})
            cur = []
    return out


def _pause_between(pauses: list[tuple[float, float]], lo: float, hi: float) -> tuple[float, float] | None:
    """The longest pause touching the gap [lo, hi] between two sentences."""
    lo, hi = min(lo, hi) - EDGE, max(lo, hi) + EDGE
    best = None
    for a, b in pauses:
        if b >= lo and a <= hi and (best is None or b - a > best[1] - best[0]):
            best = (a, b)
    return best


def _hook(text: str) -> tuple[int, list[str]]:
    parts: list[str] = []
    toks = [_norm(w) for w in _tokens(text)]
    if "?" in text:
        parts.append("starts with a question")
    if re.search(r"\d", text) or any(t in NUMBER_WORDS for t in toks):
        parts.append("opens with a number")
    turn = next((c for c in CONTRAST if c in toks), None)
    if turn:
        parts.append(f"has a turn (“{turn}”)")
    return min(40, 25 * len(parts)), parts


def _join(parts: list[str]) -> str:
    if not parts:
        return ""
    s = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
    return s[0].upper() + s[1:]


def short_title(first: str, limit: int = TITLE_MAX) -> str:
    t = re.sub(r"\s+", " ", first).strip().rstrip(".")
    if len(t) <= limit:
        return t
    cut = t[: limit - 1]
    if " " in cut:
        cut = cut[: cut.rfind(" ")]
    return cut.rstrip(",;:—- ") + "…"


def find_moments(
    sentences: list[dict[str, Any]],
    pauses: list[Any],
    duration: float,
    scenes: list[dict[str, Any]] | None = None,
    count: int = 5,
) -> list[dict[str, Any]]:
    """The top `count` non-overlapping 30–60 s windows, best first."""
    return pick(score_windows(sentences, pauses, duration, scenes), count)


def pick(cands: list[dict[str, Any]], count: int) -> list[dict[str, Any]]:
    """Best first; a window overlapping one already kept is dropped. Ranked 1..n."""
    picked: list[dict[str, Any]] = []
    for c in cands:
        if any(c["t0"] < p["t1"] and p["t0"] < c["t1"] for p in picked):
            continue
        picked.append(dict(c))
        if len(picked) >= max(1, min(10, count)):
            break
    for k, p in enumerate(picked):
        p["rank"] = k + 1
    return picked


def score_windows(
    sentences: list[dict[str, Any]],
    pauses: list[Any],
    duration: float,
    scenes: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Every 30–60 s window that starts and ends on a qualifying pause, scored, best first (overlaps allowed)."""
    sents = [s for s in sentences if float(s.get("t1", 0)) > float(s.get("t0", 0)) and str(s.get("text", "")).strip()]
    if not sents or duration <= 0:
        return []
    ps = _pauses(pauses)
    n = len(sents)
    total_words = sum(len(_tokens(s["text"])) for s in sents)
    speech = sum(float(s["t1"]) - float(s["t0"]) for s in sents)
    avg_wps = total_words / max(1e-6, duration if speech <= 0 else max(speech, duration * 0.5))

    # Where each sentence may start a Short, and where each may end one.
    starts: dict[int, float] = {}
    ends: dict[int, tuple[float, bool]] = {}
    for i, s in enumerate(sents):
        if i == 0:
            # The video's first sentence always may start a Short (from the silence before it, or the very start).
            p = _pause_between(ps, 0.0, float(s["t0"]))
            starts[i] = start_cut(*p) if p and p[0] <= EDGE else 0.0
        else:
            p = _pause_between(ps, float(sents[i - 1]["t1"]), float(s["t0"]))
            if p and (p[1] - p[0] >= START_PAUSE or (s.get("chapter_start") and p[1] - p[0] >= 0.2)):
                starts[i] = start_cut(*p)
        chapter_end = i == n - 1 or bool(sents[i + 1].get("chapter_start"))
        if i == n - 1:
            p = _pause_between(ps, float(s["t1"]), duration)
            ends[i] = (end_cut(*p) if p else r3(duration), True)
        else:
            p = _pause_between(ps, float(s["t1"]), float(sents[i + 1]["t0"]))
            if p and p[1] - p[0] >= END_PAUSE:
                ends[i] = (end_cut(*p), chapter_end)

    cands: list[dict[str, Any]] = []
    for i, t0 in starts.items():
        for j in range(i, n):
            if j not in ends:
                continue
            t1, chapter_end = ends[j]
            length = t1 - t0
            if length > MAX_LEN:
                break
            if length < MIN_LEN:
                continue
            first, last = sents[i]["text"].strip(), sents[j]["text"].strip()
            hook, parts = _hook(first)
            score = hook
            first_tok = _norm(_tokens(first)[0]) if _tokens(first) else ""
            if first_tok and first_tok not in CONNECTORS:
                score += 20
                parts.append("stands on its own")
            if chapter_end:
                score += 15
                parts.append("ends where a chapter ends")
            elif len(_tokens(last)) <= 14:
                score += 15
                parts.append("ends on a short line")
            words = sum(len(_tokens(sents[k]["text"])) for k in range(i, j + 1))
            wps = words / length
            if avg_wps > 0 and abs(wps - avg_wps) <= 0.15 * avg_wps:
                score += 10
                parts.append("keeps an even pace")
            if scenes:
                inside = sum(1 for sc in scenes if float(sc.get("t1", 0)) > t0 and float(sc.get("t0", 0)) < t1)
                if inside >= 6:
                    score += 15
                    parts.append(f"has {inside} scene changes")
            reason = _join(parts) or f"A clean {round(length)}-second stretch between two pauses"
            cands.append({
                "t0": r3(t0), "t1": r3(t1), "score": int(min(100, score)), "reason": reason[:300],
                "first_line": first[:400], "last_line": last[:400], "title": short_title(first),
                "sentence_from": i, "sentence_to": j, "seconds": r3(length),
            })

    cands.sort(key=lambda c: (-c["score"], abs(c["seconds"] - 45), c["t0"]))
    return cands
