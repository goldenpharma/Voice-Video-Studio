"""Phase 10 task 3: cards engine helpers and the kinds title, list, timers, bars, meter, counter, score, prompt.

Snapshot stills per kind (tests/snapshots/cards_kinds.png — look at it) and fit tests with very long strings: text is
shrunk or wrapped and never reaches the outer 30 px of the frame.
"""

from __future__ import annotations

import numpy as np
import pytest
from PIL import Image, ImageDraw

from studio_worker.render import engines
from studio_worker.render.engines import cards
from tests import cards_fixtures as cf
from tests import snap

KINDS = list(cf.SPECS)


def _still(eng, sc, at: float = 0.85) -> np.ndarray:
    frames = int(round((sc["t1"] - sc["t0"]) * 30))
    prep = eng.prepare(sc, frames)
    i = int(frames * at)
    return eng.frame(prep, i - i % eng.draw_step(prep))


def test_each_kind_matches_its_snapshot():
    eng = engines.make(cf.project(allow_missing=True))
    ims = [Image.fromarray(_still(eng, cf.scene(k, cf.SPECS[k], n + 1))) for n, k in enumerate(KINDS)]
    snap.check(snap.sheet(ims, cols=4), "cards_kinds", tolerance=1.5)


@pytest.mark.parametrize("kind", KINDS)
def test_long_text_never_overflows_the_frame(kind):
    eng = engines.make(cf.project(allow_missing=True))
    spec = cf.long_specs()[kind]
    spec["caption"] = cf.LONG
    a = _still(eng, cf.scene(kind, spec), at=0.95).astype(np.int16)
    bg = np.array(cards.BG)
    border = np.concatenate([a[:30].reshape(-1, 3), a[-30:].reshape(-1, 3), a[:, :30].reshape(-1, 3), a[:, -30:].reshape(-1, 3)])
    assert int((np.abs(border - bg).max(axis=1) > 6).sum()) == 0


def test_fit_helpers_keep_every_line_inside_its_width():
    d = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    for maxw in (200, 600, 1300):
        lines, size = cards.fit_wrap(d, cf.LONG * 2, 50, maxw, 3)
        assert len(lines) <= 3 and all(cards.tlen(d, ln, size, False) <= maxw for ln in lines)
        assert lines[-1].endswith("…")
        s = cards.fitw(d, cf.LONG, 80, maxw)
        assert s >= 12


def test_background_and_side_colours_follow_the_project():
    eng = engines.make(cf.project(allow_missing=True))
    a = _still(eng, cf.scene("timers", cf.SPECS["timers"]))
    assert tuple(a[1075, 1915]) == cards.BG == (246, 245, 241)
    assert eng.side("A").name == "CLAUDE APP" and eng.side("A").col == cards.BLUE == (40, 92, 180)
    assert eng.side("B").col == cards.ORANGE == (214, 120, 40)
    near = lambda col: int((np.abs(a.astype(np.int16) - np.array(col)).max(axis=2) <= 3).sum())
    assert near(cards.BLUE) > 200 and near(cards.ORANGE) > 200


def test_drawn_at_15_fps_except_the_hook():
    eng = engines.make(cf.project(allow_missing=True))
    assert eng.draw_step(eng.prepare(cf.scene("title", cf.SPECS["title"]), 120)) == 2
    assert eng.draw_step(eng.prepare(cf.scene("hook", {}), 120)) == 1


def test_no_label_words_are_added():
    """Rule 3: the engine draws only the scene's own words (the on-screen text list is what the label check reads)."""
    texts = [t for k in KINDS for t in engines.on_screen_texts(cf.scene(k, cf.SPECS[k]))]
    assert "ROUND 1" in texts and "Gears mesh, labels are clear" in texts and "7/10" in texts
    from studio_worker.render.qc import has_label_words

    assert not any(has_label_words(t) for t in texts)
