"""Fixture plans (Phase 10): a 20-second cards film and a 20-second maps film on the render_fixtures voice and pauses.

Every spec is valid against the real scene schemas (tests check that), so these are what the planner may produce.
"""

from __future__ import annotations

from tests import cards_fixtures as cf

STARTS = [0.0, 4.0, 8.0, 11.0, 14.0, 17.0, 20.0]
WORDS = [["Same", 0.0, 0.3], ["prompt.", 0.35, 0.8], ["Two", 1.0, 1.2], ["tools.", 1.25, 1.7], ["Who", 2.0, 2.2], ["wins?", 2.25, 2.7]]


def _scenes(look: str, rows: list[tuple[str, dict, int]]) -> list[dict]:
    out = []
    for k, (kind, spec, chapter) in enumerate(rows):
        out.append({"id": f"{look[:1]}0000000-0000-4000-8000-{k + 1:012d}", "idx": k + 1, "t0": STARTS[k], "t1": STARTS[k + 1], "chapter_no": chapter, "kind": kind, "spec": spec, "spec_hash": f"{look}{k}"})
    return out


def cards_plan() -> list[dict]:
    return _scenes(
        "cards",
        [
            ("hook", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Step 1"}, "captions": [{"text": "Same prompt.", "at": 0.0}, {"text": "Two tools.", "at": 1.0, "big": True}], "labels": [{"side": "A", "sub": "the chat", "at": 2.0}, {"side": "B", "sub": "the pro tool", "at": 2.25}], "badges": [{"side": "A", "big": "7/10", "small": "its own grade", "at": 2.0}]}, 1),
            ("title", {"big": "ROUND 1", "sub": "The normal Claude app", "side": "A"}, 1),
            ("clip", {"side": "A", "section": "Step 3 — gears", "speed": 1.5, "arrows": [{"text": "one tooth per swing", "x": 0.6, "y": 0.5}], "title": "The escapement", "caption": "Each pallet drops into a gap"}, 1),
            ("split", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Finished"}, "hi": "b", "badges": ["9:41", "15:00+"], "top": "Same prompt, one minute later"}, 2),
            ("chat", {"style": "light", "head": "Claude", "user": "Make a clock that ticks.", "msgs": [{"kind": "normal", "text": "Here is a clock."}, {"kind": "tool", "text": "Reading files"}, {"kind": "images", "side": "B", "section": "Step 1"}], "widgets": [{"label": "Timer", "big": "9:41"}]}, 2),
            ("score", {"side": "B", "score": "8/10", "note": "its own grade", "rows": [{"kind": "good", "text": "Gears line up"}, {"kind": "missing", "text": "No sound"}]}, 2),
        ],
    )


def maps_plan() -> list[dict]:
    return _scenes(
        "maps",
        [
            ("title_card", {"big": "The Vanishing Road", "sub": "Chapter one"}, 1),
            ("map_region", {"regions": ["Kazakhstan", "Uzbekistan"], "label": "The Aral basin", "view_from": "world", "view_to": "fit", "source_line": "Natural Earth"}, 1),
            ("map_route", {"stops": [{"place": "Istanbul"}, {"place": "Tehran"}, {"place": "Samarkand"}, {"place": "Kashgar", "label": "Kashgar"}], "view_from": "fit", "view_to": "fit"}, 1),
            ("date_card", {"date": "1868", "label": "Russian troops enter Samarkand"}, 2),
            ("quote_card", {"quote": "The road was older than every empire that claimed it.", "source": "Travel diary, 1902"}, 2),
            ("photo_full", {"photo_query": "old caravan road", "move": "push_in", "caption": "The old caravan road near Bukhara"}, 2),
        ],
    )


CARDS_CHAPTERS = [{"no": 1, "title": "Round 1", "t0": 0.0}, {"no": 2, "title": "Round 2", "t0": 11.0}]
MAPS_CHAPTERS = [{"no": 1, "title": "The Last Road", "t0": 0.0}, {"no": 2, "title": "Into the Steppe", "t0": 11.0}]


def sides() -> list[dict]:
    return cf.sides(with_files=True)
