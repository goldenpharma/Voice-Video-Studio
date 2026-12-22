"""Phase 6 Claude jobs: llm.angles, llm.titles, llm.script_part, llm.rewrite_line, llm.fact_list, llm.fact_check,
llm.auto_script (Phase A2: the whole script for an automatic video) and llm.key_test (Settings → Test).
All run on the CPU pool with the owner's Claude key (sealed per job).

Every job reports usage (tokens, web searches, cost in $ and ₹) so the app settles the `claude` meter with the
real amount. Generated text is run through the content rules; hits are reported, never removed.
"""

from __future__ import annotations

import re
from typing import Any

from ..common.errors import JobError
from ..llm import schemas
from ..llm.client import ClaudeClient, Sender
from ..llm.content_rules import find_hits, hits_by_line
from ..llm.prompts import clip, fill, results_block, system_prompt, transcripts_block

# Facts are checked in batches of 4, up to 3 web searches each (plan). Each batch's answer is capped at
# FACT_BATCH_MAX_TOKENS: the app's estimate is batches × this, so one batch can never use the whole run's room.
FACT_BATCH = 4
SEARCHES_PER_FACT = 3
FACT_BATCH_MAX_TOKENS = 3000

# Tests may set this to a recorded-answer sender.
SENDER: Sender | None = None


def _client(ctx: Any, data: dict[str, Any]) -> ClaudeClient:
    return ClaudeClient.for_job(ctx, data, sender=SENDER)


def _channel(data: dict[str, Any]) -> dict[str, Any]:
    ch = data.get("channel")
    if not isinstance(ch, dict):
        raise JobError("bad_input", "channel profile missing")
    return ch


def _max_tokens(data: dict[str, Any], default: int) -> int:
    try:
        v = int(data.get("max_tokens") or default)
    except (TypeError, ValueError):
        v = default
    return max(16, min(v, 32000))


def _finish(ctx: Any, client: ClaudeClient, result: dict[str, Any]) -> dict[str, Any]:
    report = client.report()
    ctx.usage = report
    result["usage"] = report
    return result


def _labels(text: str) -> list[str]:
    return list(dict.fromkeys(h["label"] for h in find_hits(text)))


def _search_first(data: dict[str, Any]) -> list[dict[str, Any]]:
    """No topic is suggested without a YouTube search first (the app checks too)."""
    results = data.get("results")
    if not isinstance(results, list) or data.get("searched") is not True:
        raise JobError("search_first", "no YouTube search results were sent")
    return [r for r in results if isinstance(r, dict)]


def angles(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    channel = _channel(data)
    results = _search_first(data)
    topic = str(data.get("topic") or "").strip()
    if not topic:
        raise JobError("bad_input", "topic missing")
    known = {str(r.get("id")) for r in results}
    client = _client(ctx, data)
    ctx.progress(20, "Asking Claude for angles")
    prompt = fill("angles", {"topic": topic, "results": results_block(results), "transcripts": transcripts_block(data.get("transcripts") or [], 4000)})
    out = client.ask_json(system_prompt(channel), prompt, schemas.ANGLES, max_tokens=_max_tokens(data, 2500))
    rows = []
    for a in out["angles"][:5]:
        near = [i for i in a.get("nearest_video_ids", []) if i in known][:3]
        rows.append({"angle": a["angle"].strip(), "why_not_covered": a["why_not_covered"].strip(), "nearest_video_ids": near, "content_labels": _labels(a["angle"])})
    ctx.progress(90, "Angles ready")
    return _finish(ctx, client, {"angles": rows})


def titles(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    channel = _channel(data)
    # Phase 15: the upload pack asks for titles of a video that is already made (its topic is fixed, so the
    # search-first rule for suggesting topics does not apply); it sends the script and any competitor titles.
    pack = data.get("for") == "upload_pack"
    results = [r for r in (data.get("results") or []) if isinstance(r, dict)] if pack else _search_first(data)
    max_chars = int(channel.get("title_max_chars") or 90)
    must = [str(w).strip() for w in [*(channel.get("title_must_include") or []), *(data.get("must_include") or [] if pack else [])] if str(w).strip()]
    must = list(dict.fromkeys(must))

    def check(ans: Any) -> str | None:
        slots = sorted(t["slot"] for t in ans["titles"])
        if slots != ["A", "B", "C"]:
            return "give exactly one title for each of A, B and C"
        for t in ans["titles"]:
            if len(t["title"]) >= max_chars:
                return f"title {t['slot']} is {len(t['title'])} characters; it must be under {max_chars}"
            for w in must:
                if w.lower() not in t["title"].lower():
                    return f"title {t['slot']} must include \"{w}\""
        return None

    client = _client(ctx, data)
    ctx.progress(20, "Asking Claude for 3 titles")
    if pack:
        current = [str(t).strip() for t in (data.get("current") or []) if str(t).strip()]
        prompt = fill(
            "titles_pack",
            {
                "title": clip(str(data.get("title") or ""), 200) or "(none yet)",
                "script": clip(str(data.get("script") or ""), 12000) or "(no script)",
                "results": results_block(results) if results else "(none found)",
                "current": "\n".join(f"- {t}" for t in current[:3]) or "(none yet)",
                "title_max_chars": max_chars,
                "must_include": ", ".join(must) if must else "nothing fixed",
            },
        )
    else:
        prompt = fill(
            "titles",
            {"topic": str(data.get("topic") or ""), "angle": str(data.get("angle") or "(none chosen)"), "results": results_block(results), "title_max_chars": max_chars},
        )
    out = client.ask_json(system_prompt(channel), prompt, schemas.titles_schema(max_chars), max_tokens=_max_tokens(data, 800), check=check)
    by_slot = {t["slot"]: t["title"].strip() for t in out["titles"]}
    rows = [{"slot": s, "title": by_slot[s], "content_labels": _labels(by_slot[s])} for s in ("A", "B", "C")]
    return _finish(ctx, client, {"titles": rows, "preferred": out["preferred"], "why": out["why"].strip()})


def _word_count(text: str) -> int:
    return len([w for line in text.splitlines() if not line.lstrip().startswith("#") for w in line.split()])


def script_part(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    channel = _channel(data)
    _search_first(data)
    part = int(data.get("part") or 1)
    if part not in (1, 2):
        raise JobError("bad_input", "part must be 1 or 2")
    part1 = str(data.get("part1") or "").strip()
    if part == 2 and not part1:
        raise JobError("bad_input", "part 1 is missing")
    wpm = int(channel.get("words_per_minute") or 179)
    minutes = max(1.0, min(float(data.get("target_minutes") or 10), 60.0))
    target_words = int(round(minutes * wpm))
    note = (
        f"Part 1 is the first half (about {target_words // 2} words), ending at a natural break."
        if part == 1
        else f"Part 2 is the second half (about {target_words - _word_count(part1)} words) and ends the video."
    )
    client = _client(ctx, data)
    ctx.progress(15, f"Writing part {part} of 2")
    prompt = fill(
        "script_part",
        {
            "topic": str(data.get("topic") or ""),
            "angle": str(data.get("angle") or "(none chosen)"),
            "title": str(data.get("title") or "(not chosen yet)"),
            "target_minutes": f"{minutes:g}",
            "target_words": target_words,
            "words_per_minute": wpm,
            "part": part,
            "part_note": note,
            "part1": clip(part1, 40000) if part == 2 else "(this is part 1)",
            "transcripts": transcripts_block(data.get("transcripts") or [], 8000),
        },
    )
    # Room for the words plus the facts list (about 1.5 tokens a word).
    default_tokens = min(16000, int(target_words / 2 * 1.6) + 2500)
    out = client.ask_json(system_prompt(channel), prompt, schemas.SCRIPT_PART, max_tokens=_max_tokens(data, default_tokens))
    script = out["script"].strip()
    facts = [{"claim": f["claim"].strip(), "line": f["line"].strip()} for f in out["facts_to_check"]]
    ctx.progress(90, f"Part {part} written")
    return _finish(ctx, client, {"part": part, "script": script, "facts": facts, "words": _word_count(script), "content_hits": hits_by_line(script)})


# Auto video (Phase A2): the whole script from the owner's idea in one call. The topic is the owner's own, so the
# search-first rule for suggesting topics does not apply. Chapters are needed for the description (rule 12).
AUTO_MIN_CHAPTERS = 3


def _chapters(text: str) -> int:
    return sum(1 for line in text.splitlines() if line.lstrip().startswith("#") and line.lstrip("# ").strip())


def auto_script(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    channel = _channel(data)
    topic = str(data.get("topic") or "").strip()
    if not topic:
        raise JobError("bad_input", "topic missing")
    wpm = int(channel.get("words_per_minute") or 179)
    minutes = max(1.0, min(float(data.get("target_minutes") or 10), 60.0))
    target_words = int(round(minutes * wpm))
    min_words = int(round(target_words * 0.85))
    max_words = int(round(target_words * 1.15))
    hint = str(data.get("hint") or "").strip()
    hint_text = f"The last try was refused for this reason, so do better this time: {clip(hint, 600)}" if hint else ""
    if data.get("language") == "ta":
        # Tamil channels: the voice is Tamil, so the words must be Tamil (an English script read by a Tamil voice
        # never matched and failed the voice check every time).
        tamil = (
            "Language: write the whole script in Tamil, in Tamil script, as it will be spoken by a Tamil voice. "
            "Keep brand, company and product names in English letters. Chapter headings may be in Tamil too. "
            "Count Tamil words for the length."
        )
        hint_text = f"{tamil}\n\n{hint_text}".strip()

    def check(ans: Any) -> str | None:
        n = _chapters(ans["script"])
        if n < AUTO_MIN_CHAPTERS:
            return f"the script has {n} chapter headings; it needs at least {AUTO_MIN_CHAPTERS} lines starting with '# '"
        return None

    client = _client(ctx, data)
    ctx.progress(15, "Writing the script")
    prompt = fill(
        "auto_script",
        {
            "topic": clip(topic, 2000),
            "title": clip(str(data.get("title") or "(not chosen yet)"), 200),
            "target_minutes": f"{minutes:g}",
            "target_words": target_words,
            "words_per_minute": wpm,
            "min_words": min_words,
            "max_words": max_words,
            "min_chapters": AUTO_MIN_CHAPTERS,
            "hint": hint_text,
        },
    )
    default_tokens = min(24000, int(target_words * 1.6) + 2500)
    out = client.ask_json(system_prompt(channel), prompt, schemas.SCRIPT_PART, max_tokens=_max_tokens(data, default_tokens), check=check)
    script = out["script"].strip()
    facts = [{"claim": f["claim"].strip(), "line": f["line"].strip()} for f in out["facts_to_check"]]
    ctx.progress(95, "Script written")
    return _finish(
        ctx,
        client,
        {"script": script, "facts": facts, "words": _word_count(script), "chapters": _chapters(script), "target_words": target_words, "content_hits": hits_by_line(script)},
    )


def rewrite_line(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    channel = _channel(data)
    line = str(data.get("line") or "").strip()
    if not line:
        raise JobError("bad_input", "line missing")
    reason = str(data.get("reason") or "similar")
    competitor = str(data.get("competitor_line") or "").strip()
    reason_text = {
        "similar": "It is too close to a competitor's line.",
        "content": "It mentions something the channel's content rules do not allow. Leave that out.",
    }.get(reason, "It needs new words.")
    client = _client(ctx, data)
    ctx.progress(20, "Rewriting the line")
    prompt = fill(
        "rewrite_line",
        {
            "line": line,
            "reason": reason_text,
            "competitor_line": f"The competitor's line (do not copy it): {competitor}\n" if competitor else "",
            "context": clip(str(data.get("context") or "(none)"), 3000),
        },
    )
    out = client.ask_json(system_prompt(channel), prompt, schemas.REWRITE, max_tokens=_max_tokens(data, 600))
    new = out["line"].strip()
    return _finish(ctx, client, {"line": new, "content_labels": _labels(new)})


def fact_list(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    channel = _channel(data)
    script = str(data.get("script") or "").strip()
    if not script:
        raise JobError("bad_input", "script missing")
    client = _client(ctx, data)
    ctx.progress(20, "Finding the facts in the script")
    out = client.ask_json(system_prompt(channel), fill("fact_list", {"script": clip(script, 120000)}), schemas.FACT_LIST, max_tokens=_max_tokens(data, 4000))
    facts = [{"claim": f["claim"].strip(), "line": f["line"].strip()} for f in out["facts"]][:60]
    return _finish(ctx, client, {"facts": facts})


_URL = re.compile(r"^https?://[^\s]{4,}$")


def fact_check(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    channel = _channel(data)
    facts = [f for f in (data.get("facts") or []) if isinstance(f, dict) and f.get("id") and f.get("claim")]
    if not facts:
        raise JobError("bad_input", "no facts to check")
    facts = facts[:60]
    client = _client(ctx, data)
    system = system_prompt(channel)
    results: list[dict[str, Any]] = []
    total = len(facts)
    for start in range(0, total, FACT_BATCH):
        batch = facts[start : start + FACT_BATCH]
        ctx.progress(5 + 90 * start / total, f"Checking fact {start + 1} of {total}", force=True)
        ids = sorted(str(f["id"]) for f in batch)

        def check(ans: Any, ids: list[str] = ids) -> str | None:
            got = sorted(str(r["id"]) for r in ans["results"])
            return None if got == ids else "give exactly one result for each fact id"

        listing = "\n".join(f"- {f['id']} · {clip(str(f['claim']), 600)} · {clip(str(f.get('line') or ''), 600)}" for f in batch)
        try:
            out = client.ask_json(
                system,
                fill("fact_check", {"facts": listing}),
                schemas.FACT_CHECK,
                max_tokens=min(_max_tokens(data, FACT_BATCH_MAX_TOKENS), FACT_BATCH_MAX_TOKENS),
                searches=SEARCHES_PER_FACT * len(batch),
                check=check,
            )
        except JobError as exc:
            if exc.code != "bad_answer":
                raise
            # A batch whose answer could not be used stays "unclear" so the rest of the work is kept.
            out = {"results": [{"id": f["id"], "status": "unclear", "finding": "Could not be checked this time. Press Check again.", "sources": [], "suggested_line": ""} for f in batch]}
        for r in out["results"]:
            results.append(
                {
                    "id": str(r["id"]),
                    "status": r["status"],
                    "finding": r["finding"].strip(),
                    "sources": [u for u in r["sources"] if _URL.match(u)][:3],
                    "suggested_line": r["suggested_line"].strip() if r["status"] == "wrong" else "",
                }
            )
    ctx.progress(97, f"Checked {total} of {total} facts", force=True)
    return _finish(ctx, client, {"results": results})


def key_test(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Settings → Test on the Claude card: a 5-token call."""
    client = _client(ctx, data)
    ctx.progress(30, "Asking Claude to say OK")
    text = client.ask_text("Reply with the word OK.", max_tokens=5)
    return _finish(ctx, client, {"ok": True, "reply": text.strip()[:20]})
