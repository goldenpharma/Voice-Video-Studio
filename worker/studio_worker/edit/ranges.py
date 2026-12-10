"""The keep-range calculator, line for line the same as web/src/lib/text-edit-ranges.ts (shared/edit-vectors.json
checks both). See that file for the rules: cut runs end in the middle of the pauses either side (rule 17), shortened
pauses lose their middle, re-voiced sentences are replaced by the new audio. `snap(t, lo, hi)` lets the export move a
cut point to the quietest spot within ±80 ms (never into a word).
"""

from __future__ import annotations

import math
import re
import unicodedata
from typing import Any, Callable

Snap = Callable[[float, float, float], float]
SNAP_WINDOW = 0.08


def r3(x: float) -> float:
    return math.floor(x * 1000 + 0.5) / 1000


def normalise_ranges(ranges: list[Any], n: int) -> list[list[int]]:
    items: list[list[int]] = []
    for r in ranges or []:
        try:
            a, b = int(r[0]), int(r[1])
        except (TypeError, ValueError, IndexError):
            continue
        lo, hi = max(0, min(a, b)), min(n - 1, max(a, b))
        if lo <= hi:
            items.append([lo, hi])
    items.sort()
    out: list[list[int]] = []
    for a, b in items:
        if out and a <= out[-1][1] + 1:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def _merge(holes: list[tuple[float, float]]) -> list[list[float]]:
    out: list[list[float]] = []
    for s, e in sorted(h for h in holes if h[1] > h[0]):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return out


def _subtract(holes: list[list[float]], blocks: list[dict[str, Any]]) -> list[list[float]]:
    out = holes
    for b in blocks:
        nxt: list[list[float]] = []
        for s, e in out:
            if e <= b["s"] or s >= b["e"]:
                nxt.append([s, e])
            else:
                if s < b["s"]:
                    nxt.append([s, b["s"]])
                if e > b["e"]:
                    nxt.append([b["e"], e])
        out = nxt
    return out


def run_edges(words: list[dict[str, Any]], a: int, b: int, duration: float, snap: Snap | None = None) -> tuple[float, float]:
    n = len(words)
    left = 0.0
    if a > 0:
        lo = float(words[a - 1]["e"])
        hi = max(lo, float(words[a]["s"]))
        left = (lo + hi) / 2
        if snap:
            left = min(hi, max(lo, snap(left, max(lo, left - SNAP_WINDOW), min(hi, left + SNAP_WINDOW))))
    right = float(duration)
    if b < n - 1:
        lo = float(words[b]["e"])
        hi = max(lo, float(words[b + 1]["s"]))
        right = (lo + hi) / 2
        if snap:
            right = min(hi, max(lo, snap(right, max(lo, right - SNAP_WINDOW), min(hi, right + SNAP_WINDOW))))
    return left, max(left, right)


def keep_ranges(words: list[dict[str, Any]], pauses: list[dict[str, Any]], duration: float, state: dict[str, Any], snap: Snap | None = None) -> dict[str, Any]:
    n = len(words)
    state = state or {}
    revoices = []
    for r in state.get("revoices") or []:
        try:
            f, t, d = int(r["from"]), int(r["to"]), float(r["d"])
        except (KeyError, TypeError, ValueError):
            continue
        if 0 <= f <= t < n and d > 0:
            revoices.append({"id": str(r.get("id") or ""), "from": f, "to": t, "d": d})
    revoices.sort(key=lambda r: r["from"])
    replaced = [False] * n
    for r in revoices:
        for i in range(r["from"], r["to"] + 1):
            replaced[i] = True
    cuts: list[tuple[float, float]] = []
    for a, b in normalise_ranges(state.get("cut") or [], n):
        i = a
        while i <= b:
            if replaced[i]:
                i += 1
                continue
            j = i
            while j + 1 <= b and not replaced[j + 1]:
                j += 1
            cuts.append(run_edges(words, i, j, duration, snap))
            i = j + 1
    short = state.get("short") or {}
    for p in pauses or []:
        try:
            keep = float(short.get(str(p["i"])))
        except (TypeError, ValueError):
            continue
        if not math.isfinite(keep) or keep < 0 or float(p["e"]) - float(p["s"]) <= keep:
            continue
        cuts.append((float(p["s"]) + keep / 2, float(p["e"]) - keep / 2))
    blocks = []
    for r in revoices:
        s, e = run_edges(words, r["from"], r["to"], duration, snap)
        blocks.append({"s": s, "e": e, "revoice": {"id": r["id"], "d": r["d"]}})
    removed = _subtract(_merge(cuts), blocks)
    holes: list[dict[str, Any]] = [{"s": s, "e": e} for s, e in removed] + blocks
    holes.sort(key=lambda h: (h["s"], h["e"]))

    segments: list[dict[str, Any]] = []
    cur = 0.0
    o = 0.0

    def push_src(s: float, e: float) -> None:
        nonlocal o
        a, b = r3(s), r3(e)
        if b - a < 0.001:
            return
        segments.append({"kind": "src", "s": a, "e": b, "o": r3(o)})
        o += b - a

    for h in holes:
        if h["s"] > cur:
            push_src(cur, h["s"])
        if h.get("revoice"):
            rv = h["revoice"]
            segments.append({"kind": "revoice", "id": rv["id"], "s": r3(h["s"]), "e": r3(h["e"]), "d": r3(rv["d"]), "o": r3(o)})
            o += r3(rv["d"])
        cur = max(cur, h["e"])
    if duration > cur:
        push_src(cur, float(duration))
    gone = sum(r3(e) - r3(s) for s, e in removed)
    return {"segments": segments, "total": r3(o), "cuts": len(removed), "removed": r3(gone)}


def map_time(segments: list[dict[str, Any]], t: float) -> float | None:
    for g in segments:
        if g["kind"] == "src" and g["s"] - 0.0005 <= t <= g["e"] + 0.0005:
            return r3(g["o"] + min(g["e"], max(g["s"], t)) - g["s"])
    return None


def retime_plan(src_seconds: float, new_seconds: float) -> dict[str, Any]:
    f = new_seconds / src_seconds if src_seconds > 0 else 1.0
    if 0.8 <= f <= 1.25:
        return {"mode": "stretch", "factor": r3(f)}
    return {"mode": "hold" if f > 1.25 else "trim", "factor": r3(f)}


# ---------------------------------------------------------------- filler words


def norm_word(w: str) -> str:
    s = unicodedata.normalize("NFKC", w.lower())
    s = "".join(ch for ch in s if ch.isalnum() or ch == "'")
    return s.strip("'")


def _matches_one(d: dict[str, Any], word: str, k: int) -> bool:
    if d["words"][k] == word:
        return True
    return len(d["words"]) == 1 and any(re.search(p, word) for p in d.get("patterns") or [])


def mark_fillers(words: list[dict[str, Any]], defs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    norm = [norm_word(str(x.get("w") or "")) for x in words]
    order = sorted(defs, key=lambda d: -len(d["words"]))
    out = [{k: v for k, v in x.items() if k not in ("f", "fn")} for x in words]
    i = 0
    while i < len(words):
        hit = next((d for d in order if i + len(d["words"]) <= len(words) and all(_matches_one(d, norm[i + k], k) for k in range(len(d["words"])))), None)
        if hit:
            out[i]["f"] = hit["name"]
            out[i]["fn"] = len(hit["words"])
            i += len(hit["words"])
        else:
            i += 1
    return out
