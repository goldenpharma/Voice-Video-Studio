"""Canned Claude answers for LLM_MOCK=1 (tests and local work: no key, no money, no network).

The answer is picked from the prompt's wording, and usage is worked out from the request size so cost
numbers still move like real ones.
"""

from __future__ import annotations

import json
import re
from typing import Any

from .client import Sender


def _prompt(req: dict[str, Any]) -> str:
    msgs = req.get("messages") or []
    first = msgs[0].get("content") if msgs else ""
    return first if isinstance(first, str) else json.dumps(first)


def _facts_in(prompt: str) -> list[tuple[str, str]]:
    return [(m.group(1), m.group(2)) for m in re.finditer(r"^- (\S+) · (.+?) · ", prompt, re.M)]


def _answer(prompt: str, req: dict[str, Any]) -> tuple[str, int]:
    """Returns (answer text, web searches used)."""
    if "You are now planning the scenes" in prompt:
        from .mock_scenes import plan_answer

        return plan_answer(prompt), 0
    if "Plan this one scene again" in prompt:
        from .mock_scenes import redo_answer

        return redo_answer(prompt), 0
    if "Write the description pieces" in prompt:
        return json.dumps(
            {
                "hook": "Millions bought this phone in one year.\nThen the network behind it vanished overnight.",
                "tags": ["dead phones", "failed phones", "phone history", "tech history", "retro tech", "mobile phones", "cell networks", "gadget failures", "2000s tech", "explained"],
                "pinned_comment": "Which dead phone did you own? Tell us below.",
            }
        ), 0
    if "Pick the best Shorts moments" in prompt:
        ids = re.findall(r"^- (c\d+) · ", prompt, re.M)
        m = re.search(r"Pick up to (\d+) windows", prompt)
        n = int(m.group(1)) if m else 3
        # The second candidate first (so tests can tell Claude's order from the free order), then the rest.
        order = ids[1:2] + ids[:1] + ids[2:]
        titles = ["The meeting that sank a phone", "Why fans walked away", "One fix that never shipped", "A promise nobody kept"]
        return json.dumps({"picks": [{"id": i, "reason": "Opens on a clear question and pays it off.", "title": titles[k % len(titles)]} for k, i in enumerate(order[:n])]}), 0
    if "Suggest up to 5 angles" in prompt:
        ids = re.findall(r" · ([\w-]{6,20})(?: · |$)", prompt, re.M)
        near = ids[:2]
        return json.dumps(
            {
                "angles": [
                    {"angle": "The forgotten launch that doomed it", "why_not_covered": "The results only cover the famous failures, not the launch week.", "nearest_video_ids": near},
                    {"angle": "What the engineers knew", "why_not_covered": "No result looks at the inside story.", "nearest_video_ids": near[:1]},
                    {"angle": "The price that nobody paid", "why_not_covered": "Existing videos skip the pricing story.", "nearest_video_ids": []},
                ]
            }
        ), 0
    if "Write 3 titles" in prompt:
        m = re.search(r"under (\d+) characters", prompt)
        limit = int(m.group(1)) if m else 90
        t = ["Every FAILED Phone Explained in 12 Minutes", "Why These Phones DIED So Fast", "The WORST Phone Launches Ever"]
        return json.dumps({"titles": [{"slot": s, "title": x[: limit - 1]} for s, x in zip("ABC", t)], "preferred": "A", "why": "A follows the channel pattern most closely."}), 0
    if "Write the whole narration script" in prompt:
        m = re.search(r"about (\d+) words at", prompt)
        words = int(m.group(1)) if m else 400
        t = re.search(r"himself \(no YouTube search is needed for it\):\n(.+)", prompt)
        topic = (t.group(1).strip() if t else "this story")[:120]
        filler = "The company kept building phones that nobody asked for, and every launch cost more than the last one."
        chapters = ["How it started", "What went wrong", "The last attempt", "What we learned"]
        per = max(1, words // len(chapters))
        parts = []
        for k, title in enumerate(chapters):
            first = f"This is the story of {topic}." if k == 0 else f"Then part {k + 1} of the story begins."
            body = [first]
            count = len(first.split())
            n = 0
            while count < per:
                n += 1
                line = f"{filler} That was mistake number {n} in part {k + 1}."  # every paragraph different, as in a real script
                body.append(line)
                count += len(line.split())
            paras = [" ".join(body[i : i + 3]) for i in range(0, len(body), 3)]
            parts.append(f"# {title}\n\n" + "\n\n".join(paras))
        script = "\n\n".join(parts)
        facts = [{"claim": "Every launch cost more than the last one", "line": filler}]
        return json.dumps({"script": script, "facts_to_check": facts}), 0
    if "Write part " in prompt:
        part = "2" if "Write part 2" in prompt else "1"
        if part == "1":
            script = (
                "# The phone nobody wanted\n"
                "In two thousand three, a phone launched that promised to change gaming forever.\n"
                "It sold fewer than one million units in its first year.\n\n"
                "# The launch\n"
                "The company spent a fortune on adverts, and the shelves stayed full."
            )
            facts = [{"claim": "Launched in 2003", "line": "In two thousand three, a phone launched that promised to change gaming forever."},
                     {"claim": "Sold fewer than one million units in the first year", "line": "It sold fewer than one million units in its first year."}]
        else:
            script = (
                "# What went wrong\n"
                "Players had to take the battery out to change a game.\n"
                "By two thousand five, it was gone.\n\n"
                "# The lesson\n"
                "A phone is not a console, and buyers knew it."
            )
            facts = [{"claim": "Games were changed by removing the battery", "line": "Players had to take the battery out to change a game."},
                     {"claim": "Discontinued by 2005", "line": "By two thousand five, it was gone."}]
        return json.dumps({"script": script, "facts_to_check": facts}), 0
    if "Rewrite one line" in prompt:
        m = re.search(r"^The line: (.+)$", prompt, re.M)
        line = (m.group(1) if m else "This line").strip()
        return json.dumps({"line": f"Put simply, {line[0].lower() + line[1:] if line else 'this'}"}), 0
    if "List every fact" in prompt:
        script = prompt.split("Script:", 1)[-1]
        lines = [ln.strip() for ln in script.splitlines() if re.search(r"\d|two thousand|million|first|only", ln) and not ln.strip().startswith(("#", "JSON", "{"))]
        return json.dumps({"facts": [{"claim": ln[:200], "line": ln} for ln in lines[:20]]}), 0
    if "Check these facts" in prompt:
        results = []
        searches = 0
        for fid, claim in _facts_in(prompt):
            low = claim.lower()
            status = "wrong" if "wrong" in low or "million" in low else "unclear" if "unclear" in low else "right"
            searches += 2
            results.append(
                {
                    "id": fid,
                    "status": status,
                    "finding": {"right": "Two sources agree.", "wrong": "Sources give a different number.", "unclear": "Sources disagree."}[status],
                    "sources": ["https://en.wikipedia.org/wiki/N-Gage_(device)", "https://www.example.org/history"][: 1 if status == "unclear" else 2],
                    "suggested_line": "It sold about three million units in its first two years." if status == "wrong" else "",
                }
            )
        return json.dumps({"results": results}), searches
    return "OK", 0


def mock_sender() -> Sender:
    def send(req: dict[str, Any]) -> dict[str, Any]:
        prompt = _prompt(req)
        text, searches = _answer(prompt, req)
        size = len(json.dumps(req))
        return {
            "id": "msg_mock",
            "type": "message",
            "role": "assistant",
            "model": req.get("model"),
            "content": [{"type": "text", "text": text}],
            "stop_reason": "end_turn",
            "usage": {"input_tokens": max(1, size // 4), "output_tokens": max(1, len(text) // 4), "server_tool_use": {"web_search_requests": searches}},
        }

    return send
