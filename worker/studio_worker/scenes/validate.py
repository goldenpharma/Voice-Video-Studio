"""Scene plan checks (Phase 7). Same rules as web/src/lib/scenes/validate.ts and the same test vectors
(shared/scene-validate-vectors.json). Red items block approval; amber items are shown only.
No check exists for people, faces or animals."""

from __future__ import annotations

import re
import unicodedata
from typing import Any, Callable

from .content import check_content
from .schema import MOVING_KINDS, validate_spec

MAX_STILL_SECONDS = 12
PAUSE_TOLERANCE = 0.05
JOIN_TOLERANCE = 0.011
END_TOLERANCE = 0.1

_KEYS = {"text", "caption", "amount", "label", "labels", "date", "title", "big", "sub", "chip", "items", "quote", "captions", "badges", "top", "head", "source_line", "source", "notes", "a", "b", "msgs", "points", "rows", "score", "user", "left", "right", "regions", "places", "move_from", "move_to"}
_SKIP = {"photo_query", "prompt", "src", "style", "layout", "mode", "move", "name", "type", "anim", "emphasis", "role", "hi", "who", "crop", "marks", "widgets", "sfx", "a_query", "b_query"}
_COMMON = set("a an the and or but of to in on at by for with from as is are was were be been it its this that these those vs then than so not no yes up down out over under into one two three four five six seven eight nine ten first last new old more most less part chapter round".split())
# Letters plus combining marks (Python's \w leaves out Tamil and other Indic vowel signs), so "பணம்" stays one word.
_WORD = re.compile(r"[^\W\d_][\w\u0300-\u036f\u0900-\u0dff'’&-]*")


def _latin_word(w: str) -> bool:
    """Only words written wholly in Latin letters are judged by the English dictionary."""
    return all(ch in "'’&-" or "LATIN" in unicodedata.name(ch, "") for ch in w)


def seconds(s: dict[str, Any]) -> float:
    return round(float(s["t1"]) - float(s["t0"]), 3)


def on_pause(t: float, pauses: list[list[float]]) -> bool:
    if t <= PAUSE_TOLERANCE:
        return True
    return any(a - PAUSE_TOLERANCE <= t <= b + PAUSE_TOLERANCE for a, b in pauses)


def is_still(kind: str) -> bool:
    return kind not in MOVING_KINDS


def on_screen_texts(spec: dict[str, Any]) -> list[str]:
    out: list[str] = []

    def walk(v: Any, key: str | None) -> None:
        if key is not None and key in _SKIP:
            return
        if isinstance(v, str):
            if key is None or key in _KEYS:
                out.append(v)
            return
        if isinstance(v, list):
            for x in v:
                walk(x, key if key is not None and key in _KEYS else None)
            return
        if isinstance(v, dict):
            for k, x in v.items():
                walk(x, k)

    for k, v in (spec or {}).items():
        if k == "notes":
            continue
        if k == "items" and isinstance(v, list) and any(isinstance(x, dict) for x in v):
            for it in v:
                if isinstance(it, dict) and isinstance(it.get("text"), str):
                    out.append(it["text"])
            continue
        walk(v, k)
    return [t.strip() for t in out if t.strip()]


def scene_texts(s: dict[str, Any]) -> list[dict[str, Any]]:
    ai = s.get("kind") in ("ai_picture", "ai_clip")
    spec = s.get("spec") or {}
    fields = []
    prompt = s.get("prompt") or (spec.get("prompt") if isinstance(spec.get("prompt"), str) else "")
    if prompt:
        fields.append({"where": f"scene {s['idx']} prompt", "text": prompt, "ai": ai})
    for t in on_screen_texts(spec):
        fields.append({"where": f"scene {s['idx']} on-screen text", "text": t, "ai": False})
    if isinstance(spec.get("photo_query"), str) and spec["photo_query"]:
        fields.append({"where": f"scene {s['idx']} photo words", "text": spec["photo_query"], "ai": False})
    if s.get("description"):
        fields.append({"where": f"scene {s['idx']} description", "text": s["description"], "ai": False})
    return fields


def spelling_problems(texts: list[str], script: str, brand_terms: list[str], is_word: Callable[[str], bool] | None = None) -> list[str]:
    """Brand names written with the wrong capitals, and (when an English word check is given) words that are in
    neither the script, the brand list, the common words nor the dictionary. Mirrors web/src/lib/scenes/validate.ts;
    the dictionary check runs in the app (11/12/2026), so without is_word only brand capitals are flagged and
    ordinary words are never reported by mistake."""
    vocab = {w.lower().replace("’", "'") for w in _WORD.findall(script or "")}
    brands = {b.lower(): b for b in brand_terms if b}
    out: list[str] = []
    for t in texts:
        for raw in _WORD.findall(t):
            w = raw.replace("’", "'").strip("'-")
            if not w:
                continue
            low = w.lower()
            if low in brands:
                b = brands[low]
                if w not in (b, b.upper()):
                    out.append(f"{w} → {b}")
                continue
            if low in _COMMON or low in vocab or re.sub(r"'s$", "", low) in vocab:
                continue
            if is_word is None or not _latin_word(w) or is_word(w) or is_word(low):
                continue
            parts = [p for p in re.split(r"[-&]", w) if p]
            if len(parts) > 1 and all(len(p) > 1 and (p.lower() in vocab or is_word(p)) for p in parts):
                continue
            out.append(w)
    return list(dict.fromkeys(out))


def validate_plan(scenes: list[dict[str, Any]], ctx: dict[str, Any]) -> list[dict[str, Any]]:
    """Issues: [{code, level, scenes}] (the web adds the plain sentences)."""
    ss = sorted(scenes, key=lambda s: s["idx"])
    issues: list[dict[str, Any]] = []
    gaps, overlaps = [], []
    for k in range(1, len(ss)):
        d = float(ss[k]["t0"]) - float(ss[k - 1]["t1"])
        if d > JOIN_TOLERANCE:
            gaps.append(ss[k]["idx"])
        elif d < -JOIN_TOLERANCE:
            overlaps.append(ss[k]["idx"])
    if not ss:
        issues.append({"code": "cover", "level": "red", "scenes": []})
    elif float(ss[0]["t0"]) > PAUSE_TOLERANCE or abs(float(ss[-1]["t1"]) - float(ctx["duration"])) > END_TOLERANCE:
        issues.append({"code": "cover", "level": "red", "scenes": [ss[0]["idx"], ss[-1]["idx"]]})
    if gaps:
        issues.append({"code": "gap", "level": "red", "scenes": gaps})
    if overlaps:
        issues.append({"code": "overlap", "level": "red", "scenes": overlaps})
    off = [s["idx"] for k, s in enumerate(ss) if k > 0 and not on_pause(float(s["t0"]), ctx.get("pauses") or [])]
    if off:
        issues.append({"code": "pause", "level": "red", "scenes": off})
    long = [s["idx"] for s in ss if is_still(s["kind"]) and seconds(s) > MAX_STILL_SECONDS + 0.001]
    if long:
        issues.append({"code": "too_long", "level": "red", "scenes": long})
    clips = [s["idx"] for s in ss if s["kind"] == "ai_clip"]
    if len(clips) > int(ctx.get("ai_clip_cap", 1)):
        issues.append({"code": "clip_cap", "level": "red", "scenes": clips})
    schema_bad, content_bad, product_bad, spelling = [], [], [], []
    for s in ss:
        if validate_spec(ctx["look"], s["kind"], s.get("spec") or {}):
            schema_bad.append(s["idx"])
        content = product = False
        for f in scene_texts(s):
            c = check_content(f["text"], ai=f["ai"], products=ctx.get("products"))
            content = content or bool(c["labels"])
            product = product or bool(c["products"])
        if content:
            content_bad.append(s["idx"])
        if product:
            product_bad.append(s["idx"])
        if spelling_problems(on_screen_texts(s.get("spec") or {}), ctx.get("script", ""), ctx.get("brand_terms") or []):
            spelling.append(s["idx"])
    for code, level, lst in (("schema", "red", schema_bad), ("content", "red", content_bad), ("product", "red", product_bad), ("spelling", "amber", spelling)):
        if lst:
            issues.append({"code": code, "level": level, "scenes": lst})
    return issues
