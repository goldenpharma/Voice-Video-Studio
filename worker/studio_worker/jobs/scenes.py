"""Phase 7 Claude jobs: llm.scene_plan (one call per chapter, in order, so the progress line is real) and
llm.scene_redo (one scene again). Both run on the CPU pool with the owner's Claude key and report usage so the
app settles the `claude` meter.

Every scene is checked against the look's scene schema. Scenes that do not fit get one repair call; after that
they become a plain text card marked "Needs attention". Times are snapped to the allowed cut points (sentence
starts and pauses in the voice), a still longer than 12 seconds is split at a pause, and sound effects are kept
to one scene in three. There is no rule about people, faces or animals.
"""

from __future__ import annotations

import json
import math
from typing import Any

from ..common.errors import JobError
from ..llm import schemas
from ..llm.client import ClaudeClient, Sender
from ..llm.prompts import clip, fill, system_prompt
from ..scenes.schema import AI_KINDS, SCHEMAS, kinds_for, scene_seconds, validate_spec
from ..scenes.validate import MAX_STILL_SECONDS, is_still

# Tests may set this to a recorded-answer sender.
SENDER: Sender | None = None

CUT_LEAD = 0.12
SNAP = 0.25
PHOTO_KINDS = ("photo_full", "money_photo", "photo_pair")
RECORDING_KINDS = ("clip", "split", "recording", "score")
CHARACTERS = {
    "stick": "stick figures with name tags",
    "round_head": "round-head cartoon characters",
    "none": "objects, sprites and text only (no characters)",
}


def _client(ctx: Any, data: dict[str, Any]) -> ClaudeClient:
    return ClaudeClient.for_job(ctx, data, sender=SENDER)


def _finish(ctx: Any, client: ClaudeClient, result: dict[str, Any]) -> dict[str, Any]:
    report = client.report()
    ctx.usage = report
    result["usage"] = report
    return result


def _max_tokens(data: dict[str, Any], default: int) -> int:
    try:
        v = int(data.get("max_tokens") or default)
    except (TypeError, ValueError):
        v = default
    return max(256, min(v, 16000))


# Fix 23: one answer per 20 sentences at most. A chapter of 25 sentences already needed about 4,800 tokens of
# answer, and a video planned with no chapters marked sent all 161 sentences in one call that could never fit.
PART_SENTENCES = 20


def part_tokens(sentences: int) -> int:
    """Output room for planning this many sentences: about 350 tokens a sentence (a doodle scene with its items is
    about 200), at least 3,000, at most 16,000."""
    return max(3000, min(16000, 1500 + 350 * max(0, sentences)))


def chapter_parts(ch: dict[str, Any], size: int = PART_SENTENCES) -> list[dict[str, Any]]:
    """A long chapter split into parts of at most `size` sentences, in even parts, each cut at a sentence start; a
    short chapter is one part. Parts keep the chapter's number and title; their times tile the chapter."""
    sentences = sorted(ch["sentences"], key=lambda x: float(x["t0"]))
    if len(sentences) <= size:
        return [{**ch, "sentences": sentences}]
    count = -(-len(sentences) // size)
    per = -(-len(sentences) // count)
    groups = [sentences[i : i + per] for i in range(0, len(sentences), per)]
    out: list[dict[str, Any]] = []
    for g, group in enumerate(groups):
        t0 = float(ch["t0"]) if g == 0 else float(group[0]["t0"])
        t1 = float(groups[g + 1][0]["t0"]) if g + 1 < len(groups) else float(ch["t1"])
        out.append({**ch, "sentences": group, "t0": round(t0, 3), "t1": round(t1, 3), "part": g + 1, "parts": len(groups)})
    return out


def _look(data: dict[str, Any]) -> str:
    look = str(data.get("look") or "")
    if look not in ("doodle", "cards", "maps", "painted"):
        raise JobError("bad_input", "look missing")
    return look


def needs_for(kind: str, spec: dict[str, Any], attention: bool = False) -> list[str]:
    """What a scene still needs before it can be built (same rules as web/src/lib/scenes/needs.ts)."""
    out: list[str] = []
    items = spec.get("items") if isinstance(spec.get("items"), list) else []
    if kind in PHOTO_KINDS or any(isinstance(i, dict) and i.get("type") in ("photo_card", "cutout") for i in items):
        out.append("photo")
    if kind in RECORDING_KINDS:
        out.append("recording")
    if kind in AI_KINDS:
        out.append("ai")
    if attention:
        out.append("attention")
    return out


def cut_points(chapter: dict[str, Any], pauses: list[list[float]]) -> list[float]:
    """Allowed scene starts inside a chapter: its sentence starts that sit in a pause, and the cut point of every pause in it.

    A sentence start the aligner could not place in a pause (`in_pause` false) is left out: every cut must land on a
    pause in the voice (rule 17), and the plan check refuses a scene that starts anywhere else, so offering it to Claude
    only made plans that failed the check.
    """
    t0, t1 = float(chapter["t0"]), float(chapter["t1"])
    cuts = {round(float(s["t0"]), 3) for s in chapter.get("sentences") or [] if s.get("in_pause", True) is not False}
    for a, b in pauses:
        c = round(max(float(a), float(b) - CUT_LEAD), 3)
        if t0 < c < t1:
            cuts.add(c)
    cuts.add(round(t0, 3))
    return sorted(c for c in cuts if t0 <= c < t1)


def _kinds_block(look: str) -> str:
    defs = SCHEMAS["common"]["definitions"]
    rows = [f"Definitions: {json.dumps(defs, separators=(',', ':'))}"]
    for kind in kinds_for(look):
        own = SCHEMAS[look]["kinds"].get(kind) or SCHEMAS["common"]["shared_kinds"][kind]
        rows.append(f"- {kind}: {json.dumps(own, separators=(',', ':'))}")
    return "\n".join(rows)


def _clock(t: Any) -> str:
    try:
        v = max(0.0, float(t))
    except (TypeError, ValueError):
        return "?"
    m, sec = divmod(v, 60)
    return f"{int(m)}:{sec:04.1f}"


def sides_block(sides: Any) -> str:
    """The cards look's sides for the planner: names and the sections the team marked (Phase 10)."""
    rows = []
    for s in sides if isinstance(sides, list) else []:
        if not isinstance(s, dict) or str(s.get("slot")) not in ("A", "B", "C"):
            continue
        secs = [x for x in s.get("sections") or [] if isinstance(x, dict) and x.get("name")]
        rec = "recording uploaded" if s.get("has_recording") else "no recording yet"
        parts = "; ".join(f"“{clip(str(x['name']), 60)}” {_clock(x.get('t0'))}–{_clock(x.get('t1'))}" for x in secs[:40]) or "no sections marked yet"
        rows.append(f"- {s['slot']} = {clip(str(s.get('name') or ''), 40)} ({rec}): {parts}")
    return "\n".join(rows) or "- No sides set up yet: use A and B, and leave \"section\" empty; the team will fill it in."


def _look_rules(look: str, data: dict[str, Any]) -> str:
    style = str(data.get("character_style") or "stick")
    return fill(
        f"scene_plan_{look}",
        {
            "sprites": ", ".join(SCHEMAS["doodle"]["sprites"]),
            "character_style": CHARACTERS.get(style, CHARACTERS["stick"]),
            "style": str(data.get("style") or "cinematic illustration"),
            "sides": sides_block(data.get("sides")),
        },
    )


def _characters(look: str, data: dict[str, Any]) -> str:
    if look == "doodle":
        return CHARACTERS.get(str(data.get("character_style") or "stick"), CHARACTERS["stick"])
    return "people or characters drawn in the look"


def _sentence_lines(sentences: list[dict[str, Any]]) -> str:
    return "\n".join(f"- s{int(s['i'])} · {float(s['t0']):.2f}–{float(s['t1']):.2f} · {clip(str(s.get('text') or ''), 400)}" for s in sentences)


def _snap(t: float, cuts: list[float]) -> float | None:
    best = min(cuts, key=lambda c: abs(c - t)) if cuts else None
    return best if best is not None and abs(best - t) <= SNAP else None


def _sentences_in(sentences: list[dict[str, Any]], t0: float, t1: float) -> tuple[int, int]:
    inside = [int(s["i"]) for s in sentences if t0 - 0.01 <= float(s["t0"]) < t1 - 0.01]
    if inside:
        return min(inside), max(inside)
    holder = [int(s["i"]) for s in sentences if float(s["t0"]) <= t0 + 0.01]
    i = max(holder) if holder else int(sentences[0]["i"]) if sentences else 0
    return i, i


def _fallback(look: str, words: str) -> tuple[str, dict[str, Any], str]:
    text = " ".join(words.split()[:8]) or "…"
    if look == "cards":
        return "title", {"big": text[:80]}, "Needs attention: Claude's plan for this scene did not fit."
    if look == "maps":
        return "title_card", {"big": text[:80]}, "Needs attention: Claude's plan for this scene did not fit."
    return "text_card", {"text": [{"text": text[:200], "role": "big"}]}, "Needs attention: Claude's plan for this scene did not fit."


def _arrange(raw: list[dict[str, Any]], chapter: dict[str, Any], cuts: list[float]) -> list[dict[str, Any]]:
    """Snap starts to allowed cuts, drop duplicates, first scene at the chapter start, ends at the next start."""
    t0, t1 = float(chapter["t0"]), float(chapter["t1"])
    placed: dict[float, dict[str, Any]] = {}
    for k, sc in enumerate(raw):
        try:
            start = float(sc.get("start"))
        except (TypeError, ValueError):
            continue
        snapped = round(t0, 3) if k == 0 else _snap(start, cuts)
        if snapped is None or snapped in placed:
            continue
        placed[snapped] = sc
    if not placed:
        return []
    starts = sorted(placed)
    if starts[0] != round(t0, 3):
        placed[round(t0, 3)] = placed.pop(starts[0])
        starts = sorted(placed)
    out = []
    for k, s in enumerate(starts):
        end = starts[k + 1] if k + 1 < len(starts) else t1
        sc = placed[s]
        out.append({"t0": round(s, 3), "t1": round(end, 3), "kind": str(sc.get("kind") or ""), "description": str(sc.get("description") or "").strip()[:500], "spec": sc.get("spec") if isinstance(sc.get("spec"), dict) else {}})
    return out


def _problems(look: str, scenes: list[dict[str, Any]]) -> list[str]:
    rows = []
    for k, s in enumerate(scenes):
        why = validate_spec(look, s["kind"], s["spec"])
        if why:
            rows.append(f"scene starting at {s['t0']:.2f}: {why}")
    return rows


def _split_long(scenes: list[dict[str, Any]], cuts: list[float]) -> list[dict[str, Any]]:
    """A still longer than 12 s is split at the pause nearest its middle (repeated until each part fits)."""
    out: list[dict[str, Any]] = []
    queue = list(scenes)
    while queue:
        s = queue.pop(0)
        length = s["t1"] - s["t0"]
        if is_still(s["kind"]) and length > MAX_STILL_SECONDS:
            inside = [c for c in cuts if s["t0"] + 1.0 < c < s["t1"] - 1.0]
            if inside:
                mid = min(inside, key=lambda c: abs(c - (s["t0"] + length / 2)))
                first = {**s, "t1": mid}
                second = {**s, "t0": mid, "description": (s["description"] + " (continued, slow push-in)").strip()[:500]}
                queue[0:0] = [first, second]
                continue
        out.append(s)
    return out


def _limit_sfx(scenes: list[dict[str, Any]]) -> None:
    """Sound effects on at most one scene in three (plan A7.7); later ones are dropped."""
    allowed = math.ceil(len(scenes) / 3)
    used = 0
    for s in scenes:
        if s["spec"].get("sfx"):
            if used < allowed:
                used += 1
            else:
                s["spec"] = {k: v for k, v in s["spec"].items() if k != "sfx"}


def scene_plan(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    look = _look(data)
    channel = data.get("channel")
    if not isinstance(channel, dict):
        raise JobError("bad_input", "channel profile missing")
    chapters = [c for c in (data.get("chapters") or []) if isinstance(c, dict) and c.get("sentences")]
    if not chapters:
        raise JobError("bad_input", "no timed sentences")
    pauses = [p for p in (data.get("pauses") or []) if isinstance(p, list) and len(p) == 2]
    cap = max(0, int(data.get("ai_clip_cap") or 0))
    clips_used = max(0, int(data.get("ai_clips_used") or 0))
    secs = scene_seconds(look)
    client = _client(ctx, data)
    system = system_prompt(channel)
    look_rules = _look_rules(look, data)
    kinds = _kinds_block(look)
    brand_terms = ", ".join(channel.get("brand_terms") or []) or "none"
    music = "Background music: on — keep sound effects light under it." if data.get("music_on") else "Background music: off."
    notes = clip(str(data.get("notes") or "").strip(), 1500) or "none"
    asked_tokens = _max_tokens(data, 6000)
    total = len(chapters)
    planned: list[dict[str, Any]] = []
    attention = 0
    work = [(k, part) for k, ch in enumerate(chapters) for part in chapter_parts(ch)]

    for step, (k, ch) in enumerate(work):
        where = f"chapter {k + 1} of {total}" + (f", part {ch['part']} of {ch['parts']}" if ch.get("parts") else "")
        ctx.progress(5 + 90 * step / len(work), f"Planning scenes — {where}", force=True)
        sentences = ch["sentences"]
        per_chapter_tokens = max(asked_tokens, part_tokens(len(sentences)))
        cuts = cut_points(ch, pauses)
        clips_left = max(0, cap - clips_used)
        prompt = fill(
            "scene_plan",
            {
                "chapter_no": k + 1,
                "chapter_count": total,
                "chapter_title": clip(str(ch.get("title") or f"Chapter {k + 1}"), 100)
                + (f' — part {ch["part"]} of {ch["parts"]}, the other parts are planned separately' if ch.get("parts") else ""),
                "chapter_start": f"{float(ch['t0']):.2f}",
                "chapter_end": f"{float(ch['t1']):.2f}",
                "look_name": SCHEMAS[look]["label"],
                "look_rules": look_rules,
                "sentences": _sentence_lines(sentences),
                "cuts": ", ".join(f"{c:.2f}" for c in cuts),
                "min_seconds": f"{secs['min']:g}",
                "max_seconds": f"{secs['max']:g}",
                "characters": _characters(look, data),
                "ai_clips_left": clips_left,
                "brand_terms": brand_terms,
                "music": music,
                "notes": notes,
                "kinds": kinds,
            },
        )
        try:
            out = client.ask_json(system, prompt, schemas.SCENE_PLAN, max_tokens=per_chapter_tokens)
        except JobError as exc:
            # Say where and why, so the app can show the real reason instead of only "could not finish".
            if exc.code == "bad_answer":
                raise JobError("bad_answer", f"{where[0].upper()}{where[1:]}: {exc.detail}"[:300]) from exc
            raise
        scenes = _arrange(out["scenes"], ch, cuts)
        problems = _problems(look, scenes)
        if problems or not scenes:
            # One repair call with the reasons; if that answer cannot be used either, keep the first one.
            repair = (
                prompt
                + "\n\nYour previous answer:\n"
                + clip(json.dumps(out, separators=(",", ":")), 20000)
                + "\n\nThese scenes do not fit their kind's shape:\n- "
                + "\n- ".join(problems or ["no scene started at an allowed time"])
                + "\nReply again with the whole corrected JSON object."
            )
            try:
                fixed = _arrange(client.ask_json(system, repair, schemas.SCENE_PLAN, max_tokens=per_chapter_tokens)["scenes"], ch, cuts)
                if fixed:
                    scenes = fixed
            except JobError as exc:
                if exc.code != "bad_answer":
                    raise
        if not scenes:
            scenes = [{"t0": round(float(ch["t0"]), 3), "t1": round(float(ch["t1"]), 3), "kind": "", "description": "", "spec": {}}]
        for s in scenes:
            s["attention"] = False
            if validate_spec(look, s["kind"], s["spec"]):
                words = " ".join(str(x.get("text") or "") for x in sentences if s["t0"] - 0.01 <= float(x["t0"]) < s["t1"])
                if not words:
                    words = str(next((x.get("text") for x in reversed(sentences) if float(x["t0"]) <= s["t0"] + 0.01), sentences[0].get("text") or ""))
                s["kind"], s["spec"], s["description"] = _fallback(look, words)
                s["attention"] = True
        scenes = _split_long(scenes, cuts)
        for s in scenes:
            s["chapter_no"] = int(ch.get("no") or k + 1)
            s["sentence_from"], s["sentence_to"] = _sentences_in(sentences, s["t0"], s["t1"])
            if s["kind"] == "ai_clip":
                clips_used += 1
            if s["attention"]:
                attention += 1
        planned.extend(scenes)

    _limit_sfx(planned)
    rows = [
        {
            "chapter_no": s["chapter_no"],
            "t0": s["t0"],
            "t1": s["t1"],
            "sentence_from": s["sentence_from"],
            "sentence_to": s["sentence_to"],
            "kind": s["kind"],
            "description": s["description"],
            "spec": s["spec"],
            "prompt": s["spec"].get("prompt") if s["kind"] in AI_KINDS else None,
            "needs": needs_for(s["kind"], s["spec"], s["attention"]),
        }
        for s in planned
    ]
    ctx.progress(97, f"Planned {len(rows)} scenes", force=True)
    return _finish(ctx, client, {"scenes": rows, "chapters": [int(c.get("no") or k + 1) for k, c in enumerate(chapters)], "attention": attention})


def scene_redo(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Ask Claude to plan one scene again, with an optional hint from the team."""
    look = _look(data)
    channel = data.get("channel")
    if not isinstance(channel, dict):
        raise JobError("bad_input", "channel profile missing")
    scene = data.get("scene")
    if not isinstance(scene, dict):
        raise JobError("bad_input", "scene missing")

    def check(ans: Any) -> str | None:
        return validate_spec(look, str(ans.get("kind") or ""), ans.get("spec") or {})

    client = _client(ctx, data)
    ctx.progress(20, "Asking Claude to plan this scene again")
    prompt = fill(
        "scene_redo",
        {
            "scene_no": int(scene.get("idx") or 1),
            "look_name": SCHEMAS[look]["label"],
            "look_rules": _look_rules(look, data),
            "start": f"{float(scene.get('t0') or 0):.2f}",
            "end": f"{float(scene.get('t1') or 0):.2f}",
            "words": clip(str(data.get("words") or ""), 2000) or "(no words)",
            "current": clip(json.dumps({"kind": scene.get("kind"), "description": scene.get("description"), "spec": scene.get("spec")}, separators=(",", ":")), 4000),
            "hint": clip(str(data.get("hint") or "").strip(), 500) or "Make it clearer and closer to what the words say.",
            "brand_terms": ", ".join(channel.get("brand_terms") or []) or "none",
            "kinds": _kinds_block(look),
        },
    )
    out = client.ask_json(system_prompt(channel), prompt, schemas.SCENE_REDO, max_tokens=_max_tokens(data, 1500), check=check)
    kind, spec = str(out["kind"]), dict(out["spec"])
    return _finish(
        ctx,
        client,
        {
            "kind": kind,
            "description": str(out["description"]).strip()[:500],
            "spec": spec,
            "prompt": spec.get("prompt") if kind in AI_KINDS else None,
            "needs": needs_for(kind, spec),
        },
    )
