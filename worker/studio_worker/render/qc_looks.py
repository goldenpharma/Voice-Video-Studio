"""Extra automatic checks for the cards and maps looks (Phase 10), added to the Phase 9 quality check.

cards — "sections": every footage scene names a marked section of a side with a recording, and its loop stays inside
         that section for every frame of the scene (the same loop maths the engine draws with);
        "hook_words": every hook caption is said in the voice around its pop time, and pops on a word's start
         (±0.1 s), using the alignment's timed words.
maps  — "quote_sources": every quote card has a source line;
        "map_labels": every map label fits on screen at the scene's end view, and every region / place is found.
"""

from __future__ import annotations

import re
from typing import Any

from .timeline import FPS

POP_SLACK = 0.1
SAY_WINDOW = (-0.4, 4.0)


def _check(key: str, ok: bool, line: str, **numbers: Any) -> dict[str, Any]:
    return {"key": key, "ok": bool(ok), "line": line, **numbers}


def _spec(sc: dict[str, Any]) -> dict[str, Any]:
    return sc.get("spec") if isinstance(sc.get("spec"), dict) else {}


def footage_refs(sc: dict[str, Any]) -> list[tuple[str, str]]:
    """(side slot, section name) for every footage shown by a cards scene ('' when no section was picked)."""
    kind, s = str(sc.get("kind") or ""), _spec(sc)
    if kind == "clip":
        return [(str(s.get("side") or "A").upper(), str(s.get("section") or ""))]
    if kind == "score" and s.get("section"):
        return [(str(s.get("side") or "A").upper(), str(s.get("section")))]
    if kind in ("split", "hook"):
        out = []
        for k, default in (("a", "A"), ("b", "B")):
            g = s.get(k) if isinstance(s.get(k), dict) else {}
            out.append((str(g.get("side") or default).upper(), str(g.get("section") or "")))
        return out
    if kind == "chat":
        return [(str(m.get("side") or "A").upper(), str(m.get("section") or "")) for m in s.get("msgs") or [] if isinstance(m, dict) and m.get("kind") == "images"]
    return []


def section_problems(scenes: list[dict[str, Any]], spans: list[Any], sides: list[dict[str, Any]]) -> list[str]:
    from .footage import loop_time

    by_slot = {str(x.get("slot") or "").upper(): x for x in sides if isinstance(x, dict)}
    out: list[str] = []
    for sp in spans:
        sc = scenes[sp.index]
        for slot, name in footage_refs(sc):
            side = by_slot.get(slot)
            where = f"scene {sc.get('idx')}"
            if not side or not (side.get("asset_id") or side.get("file")):
                out.append(f"{where}: side {slot} has no recording")
                continue
            if not name:
                out.append(f"{where}: pick a section of side {slot}")
                continue
            sec = next((x for x in side.get("sections") or [] if isinstance(x, dict) and str(x.get("name")) == name), None)
            if not sec:
                out.append(f"{where}: section “{name}” is not marked on side {slot}")
                continue
            t0, t1 = float(sec.get("t0") or 0), float(sec.get("t1") or 0)
            dur = float(side.get("duration") or 0)
            if t1 <= t0 or (dur and t1 > dur + 0.05):
                out.append(f"{where}: section “{name}” is outside the recording")
                continue
            speed = float(_spec(sc).get("speed") or 1.0) if sc.get("kind") == "clip" else 1.0
            for f in range(sp.frames):
                st = loop_time(f / FPS, t0, t1, speed)
                if not (t0 - 1e-6 <= st < t1):
                    out.append(f"{where}: the loop leaves section “{name}”")
                    break
    return out


def _norm_words(text: str) -> list[str]:
    return [w for w in re.sub(r"[^a-z0-9' ]+", " ", str(text or "").lower().replace("’", "'")).split() if w]


def hook_problems(scenes: list[dict[str, Any]], spans: list[Any], words: list[Any]) -> list[str]:
    timed = []
    for w in words:
        if isinstance(w, (list, tuple)) and len(w) >= 3:
            timed.append((str(w[0]), float(w[1]), float(w[2])))
        elif isinstance(w, dict) and "w" in w:
            timed.append((str(w["w"]), float(w.get("s") or 0), float(w.get("e") or 0)))
    out: list[str] = []
    for sp in spans:
        sc = scenes[sp.index]
        if sc.get("kind") != "hook":
            continue
        base = float(sc.get("t0") or 0)
        for c in _spec(sc).get("captions") or []:
            if not isinstance(c, dict) or not isinstance(c.get("at"), (int, float)):
                continue
            at = base + float(c["at"])
            near = [w for w in timed if at + SAY_WINDOW[0] <= w[1] <= at + SAY_WINDOW[1]]
            said = {x for w in near for x in _norm_words(w[0])}
            want = _norm_words(str(c.get("text") or ""))
            missing = [x for x in want if x not in said]
            label = f"scene {sc.get('idx')} “{str(c.get('text') or '')[:30]}”"
            if missing:
                out.append(f"{label} is not what the voice says there")
            elif not any(abs(w[1] - at) <= POP_SLACK for w in timed):
                out.append(f"{label} does not pop on a word")
    return out


def cards_checks(scenes: list[dict[str, Any]], spans: list[Any], data: dict[str, Any]) -> list[dict[str, Any]]:
    sides = [x for x in (data.get("sides") or []) if isinstance(x, dict)]
    bad = section_problems(scenes, spans, sides)
    checks = [_check("sections", not bad, "Every footage scene stays inside its section — OK" if not bad else "; ".join(bad[:6]), problems=len(bad))]
    if not any(scenes[sp.index].get("kind") == "hook" for sp in spans):
        checks.append(_check("hook_words", True, "Hook captions match the spoken words — no hook in this part", skipped=True))
    elif not data.get("words"):
        checks.append(_check("hook_words", True, "Hook captions match the spoken words — no word timings to check against", skipped=True))
    else:
        hb = hook_problems(scenes, spans, data.get("words") or [])
        checks.append(_check("hook_words", not hb, "Hook captions match the spoken words — OK" if not hb else "; ".join(hb[:6]), problems=len(hb)))
    return checks


def maps_checks(scenes: list[dict[str, Any]], spans: list[Any], data: dict[str, Any]) -> list[dict[str, Any]]:
    from .engines.maps import label_problems

    shown = [scenes[sp.index] for sp in spans]
    no_src = [f"scene {sc.get('idx')}" for sc in shown if sc.get("kind") == "quote_card" and not str(_spec(sc).get("source") or "").strip()]
    checks = [_check("quote_sources", not no_src, "Every quote card has a source — OK" if not no_src else "No source line: " + ", ".join(no_src[:8]), scenes=[int(str(x).split()[-1]) for x in no_src if str(x).split()[-1].isdigit()])]
    lab: list[str] = []
    for sc in shown:
        if sc.get("kind") in ("map_region", "map_route"):
            lab += [f"scene {sc.get('idx')}: {p}" for p in label_problems(sc)]
    checks.append(_check("map_labels", not lab, "Map labels fit on screen — OK" if not lab else "; ".join(lab[:6]), problems=len(lab)))
    return checks


def run(scenes: list[dict[str, Any]], spans: list[Any], data: dict[str, Any]) -> list[dict[str, Any]]:
    look = str(data.get("look") or "doodle")
    if look == "cards":
        return cards_checks(scenes, spans, data)
    if look == "maps":
        return maps_checks(scenes, spans, data)
    return []
