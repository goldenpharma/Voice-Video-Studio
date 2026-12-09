"""Phase 9 task 5: doodle engine frame function and stills mode on the 20-second fixture project."""

import numpy as np
import pytest

from studio_worker.render import canvas as cv
from studio_worker.render import timeline as tl
from studio_worker.render.engines.doodle import AssetMissing, DoodleEngine, on_screen_texts, stills
from tests import render_fixtures as rf


@pytest.fixture(scope="module")
def project(tmp_path_factory):
    folder = tmp_path_factory.mktemp("photos")
    files = rf.photos(folder)
    scenes = rf.scenes()
    eng = DoodleEngine("Handset Graveyard", rf.CHAPTERS, "stick", files)
    spans = tl.spans([s["t0"] for s in scenes], rf.DURATION)
    return eng, scenes, spans


def test_twenty_second_fixture_renders_every_scene_at_1920x1080(project):
    eng, scenes, spans = project
    times = [s.f0 / 30 + s.frames / 30 * 0.8 for s in spans]
    ims = stills(eng, scenes, spans, times)
    assert len(ims) == 6
    for im in ims:
        assert im.size == (1920, 1080) and im.mode == "RGB"
        a = np.asarray(im).astype(np.int16)
        assert (a - np.array(cv.PAPER)).std() > 3  # not a blank page


def _has(a: np.ndarray, col: tuple[int, int, int], tol: int = 0, min_px: int = 50) -> bool:
    return int((np.abs(a.astype(np.int16) - np.array(col)).max(axis=2) <= tol).sum()) >= min_px


def test_palette_pixels_match_rule_17(project):
    eng, scenes, spans = project
    doodle = stills(eng, scenes, spans, [3.5])[0]
    a = np.asarray(doodle)
    # Paper exactly in the bottom-right corner (no item, no header there).
    assert tuple(a[1070, 1910]) == cv.PAPER == (250, 249, 246)
    assert _has(a, cv.INK) and cv.INK == (24, 24, 28)
    assert _has(a, cv.RED) and cv.RED == (208, 63, 45)
    money = np.asarray(stills(eng, scenes, spans, [13.5])[0])
    assert _has(money, cv.BLUE) and cv.BLUE == (40, 92, 160)
    assert _has(a, cv.GREY, tol=2, min_px=10) and cv.GREY == (150, 150, 152)  # the header's channel name


def test_header_shows_the_chapter_label_of_the_scene(project):
    eng, scenes, spans = project
    a, b = stills(eng, scenes, spans, [1.0, 15.0])
    hdr_a = np.asarray(a)[30:110, 60:700]
    hdr_b = np.asarray(b)[30:110, 60:700]
    assert _has(hdr_a, cv.RED, tol=6, min_px=20)  # the red chapter number
    assert np.abs(hdr_a.astype(int) - hdr_b.astype(int)).mean() > 1  # "01 AMP'D MOBILE" vs "03 THE END"


def test_same_scene_always_looks_the_same(project):
    eng, scenes, spans = project
    a = np.asarray(stills(eng, scenes, spans, [2.0])[0])
    eng2 = DoodleEngine("Handset Graveyard", rf.CHAPTERS, "stick", eng.files)
    b = np.asarray(stills(eng2, scenes, spans, [2.0])[0])
    assert np.array_equal(a, b)


def test_items_pop_in_after_their_delay(project):
    eng, scenes, spans = project
    early, late = stills(eng, scenes, spans, [0.0, 1.5])
    # At 0 s only paper + header (plus the first fade frame): far less ink than when the items are in.
    ink_early = (np.asarray(early).sum(axis=2) < 150).sum()
    ink_late = (np.asarray(late).sum(axis=2) < 150).sum()
    assert ink_late > ink_early * 3


def test_a_missing_photo_stops_the_full_video_but_shows_a_placeholder_in_the_sample(project):
    eng, scenes, spans = project
    broken = [dict(s) for s in scenes]
    broken[1] = {**broken[1], "slots": {}}
    with pytest.raises(AssetMissing) as e:
        eng.prepare(broken[1], 120)
    assert e.value.code == "asset_missing" and e.value.scene_idx == 2
    sample = DoodleEngine("Handset Graveyard", rf.CHAPTERS, "stick", eng.files, allow_missing=True)
    prep = sample.prepare(broken[1], 120)
    assert prep.missing


def test_ai_kinds_render_a_neutral_placeholder_without_ai_labels(project):
    eng, _, _ = project
    scene = {"id": "x", "idx": 9, "chapter_no": 1, "kind": "ai_picture", "spec": {"prompt": "a tower at dusk"}}
    prep = eng.prepare(scene, 60)
    assert prep.items and not prep.missing
    assert on_screen_texts(scene) == []


def test_on_screen_texts_lists_every_text(project):
    _, scenes, _ = project
    assert on_screen_texts(scenes[0]) == ["VOICESTREAM", "worst possible moment"]
    assert on_screen_texts(scenes[4]) == ["1999", "Launch", "2008", "Shut down"]


def test_placeholder_card_uses_only_rule_17_colours(project):
    """Phase 9 fix: the neutral card for AI pictures / clips is paper, grey tint and grey — no white stripes."""
    eng, _, _ = project
    scene = {"id": "ph1", "idx": 9, "chapter_no": 1, "kind": "ai_picture", "spec": {"prompt": "a quiet street"}}
    prep = eng.prepare(scene, 60)
    a = np.asarray(eng.frame(prep, 50)).reshape(-1, 3).astype(np.int16)
    allowed = [cv.PAPER, cv.INK, cv.RED, cv.BLUE, cv.GREY, cv.TINT_BLUE, cv.TINT_GREY, cv.TINT_RED]
    colours, counts = np.unique(a, axis=0, return_counts=True)
    for c in colours[counts > 2000]:
        assert min(np.abs(np.array(x) - c).sum() for x in allowed) <= 12, tuple(c)
    assert int((np.abs(a - np.array(cv.WHITE)).max(axis=1) <= 2).sum()) < 50
