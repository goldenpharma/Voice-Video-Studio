"""Canned scene plans for LLM_MOCK=1, one set per look (Phase 7). One scene per sentence, starting at the
sentence start, rotating through a few valid kinds of the look; on-screen words come from the sentence itself."""

from __future__ import annotations

import json
import re
from typing import Any

_LINE = re.compile(r"^- s(\d+) · ([\d.]+)–([\d.]+) · (.*)$", re.M)


def _words(text: str, n: int) -> str:
    w = re.findall(r"[A-Za-z][A-Za-z'’-]*", text)
    return " ".join(w[:n]) or "Next"


def canned(look: str, i: int, text: str) -> tuple[str, str, dict[str, Any]]:
    short = _words(text, 4)
    if look == "doodle":
        rot = [
            ("doodle", f"Phone sprite on the left, '{short}' in red on the right", {"layout": "left_right", "items": [{"type": "sprite", "name": "phone", "slot": 0, "anim": "pop"}, {"type": "text", "text": short, "slot": 1, "emphasis": "red"}], "sfx": [{"name": "pop", "at": 0.2}]}),
            ("photo_full", "Real photo with a slow push-in", {"photo_query": "old mobile phone store", "move": "push_in"}),
            ("text_card", f"Big text: '{short}'", {"text": [{"text": short, "role": "big", "emphasis": "red"}]}),
            ("doodle", "A stick figure next to a gravestone", {"layout": "two_up", "items": [{"type": "character", "name": "customer", "slot": 0}, {"type": "sprite", "name": "gravestone", "slot": 1, "anim": "draw"}]}),
        ]
    elif look == "cards":
        rot = [
            ("title", f"Title card: '{short}'", {"big": short}),
            ("list", "List of the test rules", {"title": short, "items": [_words(text, 3)]}),
            ("split", "Both runs side by side", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Step 1"}, "top": short}),
            ("meter", "A meter filling to 70 percent", {"pct": 70, "label": short}),
        ]
    elif look == "maps":
        rot = [
            ("map_region", "The region lights up", {"regions": ["Italy"], "label": short, "view_from": "europe", "view_to": "fit"}),
            ("photo_full", "Ruins photo with a slow pan", {"photo_query": "ancient road ruins", "move": "pan_left"}),
            ("date_card", f"Date card: {short}", {"date": "117 AD", "label": short}),
            ("map_route", "The road drawn from Rome to Carthage", {"stops": [{"place": "Rome"}, {"place": "Carthage"}], "view_from": "fit", "view_to": "fit"}),
        ]
    else:
        rot = [
            ("ai_picture", "Painted scene of the moment", {"style": "cinematic-illustration", "prompt": f"a painted scene showing {short.lower()}, warm light"}),
            ("text_card", f"Big text: '{short}'", {"text": [{"text": short, "role": "big"}]}),
        ]
    return rot[i % len(rot)]


def plan_answer(prompt: str) -> str:
    m = re.search(r"^The look: (.+)\.$", prompt, re.M)
    label = (m.group(1) if m else "").lower()
    look = "doodle" if "doodle" in label else "cards" if "card" in label else "maps" if "map" in label else "painted"
    scenes = []
    for n, (i, t0, _t1, text) in enumerate(_LINE.findall(prompt)):
        kind, desc, spec = canned(look, n, text)
        scenes.append({"start": float(t0), "sentence_from": int(i), "sentence_to": int(i), "kind": kind, "description": desc, "spec": spec})
    return json.dumps({"scenes": scenes})


def redo_answer(prompt: str) -> str:
    m = re.search(r"^Plan this one scene again\. It is scene \d+ of a video in the look: (.+)\.$", prompt, re.M)
    label = (m.group(1) if m else "").lower()
    look = "doodle" if "doodle" in label else "cards" if "card" in label else "maps" if "map" in label else "painted"
    words = prompt.split("covers these words:", 1)[-1].split("\n\n", 1)[0]
    kind, desc, spec = canned(look, 2, words)
    return json.dumps({"kind": kind, "description": desc, "spec": spec})
