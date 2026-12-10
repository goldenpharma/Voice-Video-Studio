"""Phase 10 task 2: the formal engine interface. The doodle look moved onto it without changing its output.

tests/snapshots/doodle_stills.png was made from the Phase 9 engine before the move; the same stills must still match.
"""

from __future__ import annotations

import numpy as np
from PIL import Image

from studio_worker.render import timeline as tl
from studio_worker.render.engines import doodle
from tests import render_fixtures as rf
from tests import snap

TIMES = [1.5, 3.9, 6.0, 9.5, 12.8, 15.9, 18.5, 0.05]


def _doodle_stills(tmp_path) -> list[Image.Image]:
    files = rf.photos(tmp_path / "in")
    scenes = rf.scenes()
    spans = tl.spans([s["t0"] for s in scenes], rf.DURATION)
    eng = doodle.DoodleEngine("Handset Graveyard", rf.CHAPTERS, "stick", files, False)
    return doodle.stills(eng, scenes, spans, TIMES)


def test_doodle_stills_match_the_phase_9_snapshot(tmp_path):
    snap.check(snap.sheet(_doodle_stills(tmp_path), cols=4), "doodle_stills", tolerance=1.0)


def test_the_functional_interface_gives_the_same_frame_as_the_engine(tmp_path):
    from studio_worker.render import engines

    files = rf.photos(tmp_path / "in")
    scene = rf.scenes()[0]
    ctx = engines.prepare(engines.Project("doodle", "Handset Graveyard", rf.CHAPTERS, "stick", files))
    a = engines.frame(scene, 2.0, 0.5, ctx)
    eng = doodle.DoodleEngine("Handset Graveyard", rf.CHAPTERS, "stick", files)
    b = eng.frame(eng.prepare(scene, 120), 60)
    assert a.shape == (1080, 1920, 3) and np.array_equal(a, b)


def test_draw_step_two_writes_each_drawn_frame_twice(tmp_path, monkeypatch):
    """An engine drawn at 15 fps (draw_step 2) produces exactly the scene's 30 fps frame count, pairs identical."""
    from studio_worker.render import encode, pipeline

    calls: list[int] = []

    class Half:
        look, version = "doodle", "t"

        def prepare(self, scene, frames):
            return frames

        def draw_step(self, prep):
            return 2

        def frame(self, prep, i):
            calls.append(i)
            f = np.zeros((1080, 1920, 3), np.uint8)
            f[:] = (i * 4) % 255
            return f

    monkeypatch.setattr(pipeline.EngineArgs, "engine", lambda self: Half())
    args = pipeline.EngineArgs("", [], "stick", {}, False)
    out = tmp_path / "s.mp4"
    status, _, path = pipeline._draw_scene(({"id": "x", "idx": 1}, 9, args, str(out)))
    assert status == "ok" and encode.frame_count(out) == 9
    assert calls == [0, 2, 4, 6, 8]


def test_unknown_look_is_refused():
    import pytest

    from studio_worker.common.errors import JobError
    from studio_worker.jobs.render import _look

    with pytest.raises(JobError):
        _look({"look": "oil_sketch"})
