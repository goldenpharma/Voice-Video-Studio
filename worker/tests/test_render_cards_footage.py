"""Phase 10 task 4: footage extraction, sections, clip, split, chat and hook.

Checks: a loop never leaves its section (property test over random sections, speeds and times, and on real frames
read while rendering); the hook's caption pops within one frame of the word's time. Real recordings are made at test
time with ffmpeg; frames are extracted once and reused.
"""

from __future__ import annotations

import random

import numpy as np
import pytest
from PIL import Image

from studio_worker.render import engines, footage
from studio_worker.render.engines import cards
from tests import cards_fixtures as cf
from tests import snap


@pytest.fixture(scope="module")
def rec(tmp_path_factory):
    root = tmp_path_factory.mktemp("footage")
    mp = pytest.MonkeyPatch()
    mp.setenv("WORKER_RENDER_CACHE", str(root / "cache" / "render-scenes"))
    a = footage.extract(cf.recording(root / "a.mp4", hue="blue"), "rec-a")
    b = footage.extract(cf.recording(root / "b.mp4", hue="orange"), "rec-b")
    yield {"A": str(a), "B": str(b)}
    mp.undo()


def test_loop_time_never_leaves_its_section():
    rng = random.Random(10)
    for _ in range(20000):
        t0 = rng.uniform(0, 60)
        t1 = t0 + rng.uniform(0.2, 20)
        st = footage.loop_time(rng.uniform(0, 300), t0, t1, rng.choice([0.25, 0.5, 1, 1.5, 2, 4, 8]))
        assert t0 <= st < t1
        idx = footage.frame_index(st)
        assert t0 - 1e-6 <= (idx - 1) / footage.FPS < t1


def test_frames_are_extracted_once_at_15_fps_1280_wide(rec, tmp_path):
    fs = footage.FrameSet(rec["A"])
    assert fs.count == 180 and fs.size == (1280, 720) and abs(fs.duration - 12.0) < 0.01
    again = footage.extract(tmp_path / "does-not-exist.mp4", "rec-a")  # cached: the file is not read again
    assert str(again) == rec["A"]


@pytest.mark.parametrize("speed", [0.5, 1.0, 2.0, 3.7])
def test_clip_and_split_scenes_read_only_frames_inside_their_sections(rec, speed):
    eng = engines.make(cf.project(rec))
    for sc in (
        cf.scene("clip", {"side": "A", "section": "Step 3 — gears", "speed": speed}, seconds=9.0),
        cf.scene("split", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Finished"}, "hi": "b"}, seconds=9.0),
    ):
        eng.side("A").footage.read.clear()
        eng.side("B").footage.read.clear()
        prep = eng.prepare(sc, 270)
        for i in range(0, 270, 2):
            eng.frame(prep, i)
        if sc["kind"] == "clip":
            assert eng.side("A").footage.read and all(6.0 <= st < 9.5 for st in eng.side("A").footage.read)
        else:
            assert all(0.0 <= st < 4.0 for st in eng.side("A").footage.read)
            assert all(8.0 <= st < 11.5 for st in eng.side("B").footage.read)


def test_hook_caption_pops_within_one_frame_of_the_word_time(rec):
    eng = engines.make(cf.project(rec))
    spec = {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Step 1"},
            "captions": [{"text": "same prompt.", "at": 0.0}, {"text": "same model.", "at": 1.234}, {"text": "worth the wait?", "at": 3.01, "big": True}],
            "labels": [{"side": "A", "sub": "the chat", "at": 0.5}, {"side": "B", "sub": "the pro tool", "at": 2.0}],
            "badges": [{"side": "A", "big": "< 10 min", "small": "finished first", "at": 2.4}, {"side": "B", "big": "7/10", "small": "its own grade", "at": 2.6}]}
    sc = cf.scene("hook", spec, seconds=4.0)
    prep = eng.prepare(sc, 120)
    assert eng.draw_step(prep) == 1
    first = next(i for i in range(120) if i / 30 >= 1.234)
    assert first / 30 - 1.234 < 1 / 30
    assert cards.hook_caption(spec, (first - 1) / 30)["text"] == "same prompt."
    assert cards.hook_caption(spec, first / 30)["text"] == "same model."
    band = lambda i: eng.frame(prep, i)[860:940].astype(np.int16)
    # The caption area changes between the last frame before the word and the frame of the word.
    assert np.abs(band(first) - band(first - 1)).mean() > np.abs(band(first - 1) - band(first - 2)).mean() + 1.0


def test_missing_recording_is_refused_in_the_full_film_and_a_quiet_panel_in_the_sample():
    from studio_worker.render.engines.doodle import AssetMissing

    sc = cf.scene("clip", {"side": "A", "section": "Step 1"})
    with pytest.raises(AssetMissing):
        engines.make(cf.project({}, allow_missing=False)).prepare(sc, 120)
    eng = engines.make(cf.project({}, allow_missing=True))
    assert eng.prepare(sc, 120).missing


def test_footage_kinds_match_their_snapshot(rec):
    eng = engines.make(cf.project(rec))
    specs = [
        ("clip", {"side": "A", "section": "Step 3 — gears", "title": "The escapement: one tooth per swing", "arrows": [{"text": "one tooth per swing", "x": 0.6, "y": 0.5}], "finished": True, "caption": "Each pallet drops into a gap"}),
        ("clip", {"side": "A", "section": "Step 3 — gears", "crop": "anchor close-up"}),
        ("split", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Finished"}, "hi": "b", "badges": ["7/10", "7/10"], "top": "Same story, same score"}),
        ("chat", {"style": "light", "head": "Claude app · Opus · High", "user": "Make a 30-second animated explainer of a clock.", "msgs": [{"kind": "tool", "text": "Checking which tools are available"}, {"kind": "highlight", "text": "I'll draw the animation in code and render it with ffmpeg."}, {"kind": "images", "side": "A", "section": "Step 1"}], "widgets": [{"label": "my clock", "big": "0:00", "small": "pressed Enter"}]}),
        ("chat", {"style": "dark", "msgs": [{"kind": "normal", "text": "Done. 30 seconds, 1920×1080, 30 fps."}]}),
        ("hook", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Step 1"}, "captions": [{"text": "same prompt.", "at": 0.0}], "labels": [{"side": "A", "sub": "the chat", "at": 0.2}, {"side": "B", "sub": "the pro tool", "at": 0.3}], "badges": [{"side": "A", "big": "7/10", "small": "its own grade", "at": 0.5}]}),
    ]
    ims = []
    for n, (k, spec) in enumerate(specs):
        sc = cf.scene(k, spec, n + 1)
        prep = eng.prepare(sc, 120)
        i = 102
        ims.append(Image.fromarray(eng.frame(prep, i - i % eng.draw_step(prep))))
    snap.check(snap.sheet(ims, cols=3), "cards_footage", tolerance=2.0)
