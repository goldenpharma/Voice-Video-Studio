"""Phase 9 task 3: drawing kit, text fit, fonts and the sprite set.

The full contact sheet of every sprite is committed as tests/snapshots/sprites.png (look at it). The test compares a
480-px-wide copy with it. Refresh on purpose with UPDATE_SNAPSHOTS=1 .venv/bin/python -m pytest tests/test_render_sprites.py
"""

import os
import random
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from studio_worker.render import canvas as cv
from studio_worker.render import sprites as sp

SNAP = Path(__file__).parent / "snapshots"


def _small(im: Image.Image) -> np.ndarray:
    return np.asarray(im.convert("RGB").resize((480, round(480 * im.height / im.width)), Image.LANCZOS), dtype=np.int16)


def test_contact_sheet_of_all_sprites_matches_the_committed_snapshot():
    sheet = sp.contact_sheet()
    path = SNAP / "sprites.png"
    if os.environ.get("UPDATE_SNAPSHOTS") == "1":
        SNAP.mkdir(parents=True, exist_ok=True)
        sheet.save(path, optimize=True)
    if not path.exists():
        pytest.fail("missing tests/snapshots/sprites.png; run with UPDATE_SNAPSHOTS=1")
    with Image.open(path) as ref:
        assert ref.size == sheet.size
        diff = np.abs(_small(ref) - _small(sheet)).mean()
    assert diff <= 3.0, f"sprite sheet differs from its snapshot by {diff:.2f}"


def test_twenty_sprites_plus_characters_and_diagrams_match_the_scene_schema():
    from studio_worker.scenes.schema import SPRITES

    assert sorted(sp.SPRITE_NAMES) == sorted(SPRITES)
    assert len(sp.SPRITE_NAMES) == 20
    assert set(sp.PEOPLE) == {"stick", "round_head", "crowd"}


def test_same_seed_same_drawing_and_wobble_differs_by_seed():
    a = np.asarray(sp.make("gravestone", random.Random(5), "NEXTEL"))
    b = np.asarray(sp.make("gravestone", random.Random(5), "NEXTEL"))
    c = np.asarray(sp.make("gravestone", random.Random(6), "NEXTEL"))
    assert np.array_equal(a, b)
    assert not np.array_equal(a, c)


def test_bundled_marker_and_hand_fonts_are_used():
    assert cv.font_path("marker").endswith("PermanentMarker-Regular.ttf")
    assert cv.font_path("hand").endswith("PatrickHand-Regular.ttf")
    assert cv.font_path("mono").endswith("DejaVuSansMono.ttf")


@pytest.mark.parametrize("txt,maxw", [("$29.7B", 210), ("VOICESTREAM", 200)])
def test_text_is_shrunk_to_fit_its_shape(txt, maxw):
    size = cv.fit_size(txt, "marker", 120, maxw)
    assert size < 120
    assert cv.text_width(txt, "marker", size) <= maxw


def _ink_columns(im: Image.Image) -> tuple[int, int]:
    a = np.asarray(im)
    dark = (a[:, :, 3] > 200) & (a[:, :, :3].sum(axis=2) < 200)
    cols = np.where(dark.any(axis=0))[0]
    return int(cols.min()), int(cols.max())


def test_long_labels_stay_inside_the_gravestone_and_the_money_bag():
    for name, short, long_ in (("gravestone", "AMP", "VOICESTREAM"), ("moneybag", "$1", "$29.7B")):
        a = sp.make(name, random.Random(3), short)
        b = sp.make(name, random.Random(3), long_)
        assert a.size == b.size  # the text never widens the sprite
        # Text pixels (dark, inside the outline) stay within the middle of the shape.
        arr = np.asarray(b)
        h = arr.shape[0]
        band = Image.fromarray(arr[int(h * 0.5) : int(h * 0.75)])
        lo, hi = _ink_columns(band)
        assert lo >= 5 and hi <= b.width - 5


def test_ampersand_uses_the_hand_font_15_percent_larger():
    assert cv.pick_font("AT&T", "marker", 100) == ("hand", 115)
    assert cv.pick_font("SPRINT", "marker", 100) == ("marker", 100)


def test_sprites_use_only_the_palette_and_its_tints():
    allowed = [cv.PAPER, cv.INK, cv.RED, cv.BLUE, cv.GREY, cv.WHITE, cv.TINT_BLUE, cv.TINT_GREY, cv.TINT_RED]
    sheet = np.asarray(sp.contact_sheet()).reshape(-1, 3).astype(np.int16)
    colours, counts = np.unique(sheet, axis=0, return_counts=True)
    big = colours[counts > 2000]  # solid areas (edges blend, so only large areas are checked)
    for c in big:
        assert min(np.abs(np.array(a) - c).sum() for a in allowed) <= 12, tuple(c)
