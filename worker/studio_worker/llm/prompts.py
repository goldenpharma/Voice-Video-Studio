"""Fills the prompt texts (prompts/*.md, shipped as prompts_data.py) with a channel profile and job data."""

from __future__ import annotations

import re
from typing import Any

from ..common.errors import JobError
from .content_rules import rules_sentence
from .prompts_data import PROMPTS

_SLOT = re.compile(r"\{\{(\w+)\}\}")


def fill(name: str, values: dict[str, Any]) -> str:
    text = PROMPTS[name]

    def sub(m: re.Match[str]) -> str:
        key = m.group(1)
        if key not in values:
            raise JobError("bad_input", f"prompt {name} needs {key}")
        return str(values[key])

    return _SLOT.sub(sub, text)


def _mmss(seconds: Any) -> str:
    try:
        s = int(seconds)
    except (TypeError, ValueError):
        return "not set"
    return f"{s // 60}:{s % 60:02d}"


def system_prompt(channel: dict[str, Any]) -> str:
    """The shared rules every Claude job starts with (plan: channel profile, US spelling, structure only,
    sources, content rules, search first)."""
    must = channel.get("title_must_include") or []
    brands = channel.get("brand_terms") or []
    min_words = channel.get("min_words")
    return fill(
        "system",
        {
            "channel_name": channel.get("name") or "this channel",
            "script_rules": (channel.get("script_rules") or "none written yet").strip(),
            "title_pattern": (channel.get("title_pattern") or "no fixed pattern").strip(),
            "title_max_chars": int(channel.get("title_max_chars") or 90),
            "title_must_include": ", ".join(must) if must else "nothing fixed",
            "chapter_rules": (channel.get("chapter_rules") or "none written yet").strip(),
            "min_length": _mmss(channel.get("min_length_seconds")),
            "target_length": f"{_mmss(channel.get('target_min_seconds'))} to {_mmss(channel.get('target_max_seconds'))}",
            "words_per_minute": int(channel.get("words_per_minute") or 179),
            "min_words": f"; at least {int(min_words)} words" if min_words else "",
            "brand_terms": ", ".join(brands) if brands else "none",
            "content_rules": rules_sentence(),
        },
    )


def clip(text: str, limit: int) -> str:
    text = text or ""
    return text if len(text) <= limit else text[:limit] + " …"


def transcripts_block(transcripts: list[dict[str, Any]], limit_each: int = 6000) -> str:
    rows = [f"[{t.get('title', 'Competitor video')}]\n{clip(str(t.get('text') or ''), limit_each)}" for t in transcripts if t.get("text")]
    return "\n\n".join(rows) if rows else "(none)"


def results_block(results: list[dict[str, Any]]) -> str:
    rows = []
    for r in results[:25]:
        tags = [x for x in ("competitor" if r.get("competitor") else "", "close" if r.get("close") else "") if x]
        rows.append(f"- {r.get('title', '')} · {r.get('channel', '')} · {r.get('views', '?')} views · {r.get('published', '?')} · {r.get('id', '')}" + (f" · {', '.join(tags)}" if tags else ""))
    return "\n".join(rows) if rows else "(no videos found)"
