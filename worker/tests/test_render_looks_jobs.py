"""Phase 10 task 6: render.scene_stills (any look) and the extra quality checks of the cards and maps looks."""

from __future__ import annotations

import io

import pytest
from PIL import Image

from studio_worker.common.runner import run_job
from studio_worker.jobs import COMPUTE, REGISTRY
from studio_worker.render import qc_looks
from studio_worker.render import timeline as tl
from tests import cards_fixtures as cf
from tests import maps_fixtures as mf
from tests import render_fixtures as rf
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-cccccccccccc"


def test_job_is_registered_on_the_cpu_pool():
    assert "render.scene_stills" in REGISTRY and COMPUTE["render.scene_stills"] == "cpu"


def _run(tmp_path, data: dict, files: dict[str, str]):
    app = FakeApp(SECRET)
    urls = {}
    for key, path in files.items():
        store = f"projects/p/in/{key}{path[path.rfind('.'):]}"
        app.files[store] = open(path, "rb").read()
        urls[key] = f"https://app.test/files/{store}"
    req = {"job_id": JOB, "type": "render.scene_stills", "compute": "cpu", "input": {**data, "file_urls": urls}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch"), app


def _stills(app, body):
    assert body["status"] == "done", body
    st = body["result"]["stills"]
    assert [s["at"] for s in st] == ["start", "middle", "end"]
    ims = [Image.open(io.BytesIO(app.storage[s["path"]])) for s in st]
    assert all(im.size == (960, 540) for im in ims)
    assert [f["kind"] for f in body["files"]] == ["scene_still"] * 3
    return ims


@pytest.fixture()
def cache(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKER_RENDER_CACHE", str(tmp_path / "cache"))
    return tmp_path


def test_stills_for_a_doodle_scene(cache):
    files = rf.photos(cache / "in")
    sc = rf.scenes()[0]
    body, app = _run(cache, {"look": "doodle", "scene": sc, "chapters": rf.CHAPTERS, "channel_name": "Handset Graveyard"}, files)
    ims = _stills(app, body)
    assert ims[0].tobytes() != ims[2].tobytes()


def test_stills_for_a_cards_split_with_real_recordings(cache):
    a = cf.recording(cache / "in" / "a.mp4", hue="blue")
    b = cf.recording(cache / "in" / "b.mp4", hue="orange")
    sc = cf.scene("split", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Finished"}, "hi": "B", "top": "Same prompt"})
    body, app = _run(cache, {"look": "cards", "scene": sc, "chapters": cf.CHAPTERS, "channel_name": "Prompt To Frame", "sides": cf.sides(with_files=True)}, {"rec-a": str(a), "rec-b": str(b)})
    ims = _stills(app, body)
    # the recordings are really there: the left card is bluish, the right one orange-ish
    import numpy as np

    a_ = np.asarray(ims[1].convert("RGB"), dtype=np.float32)
    left, right = a_[150:450, 80:440].reshape(-1, 3).mean(0), a_[150:450, 520:880].reshape(-1, 3).mean(0)
    assert left[2] > left[0] and right[0] > right[2], (left, right)


def test_stills_for_a_maps_region(cache):
    body, app = _run(cache, {"look": "maps", "scene": mf.scene("map_region", mf.SPECS["map_region"]), "chapters": mf.CHAPTERS, "channel_name": "The Vanishing Road"}, {})
    ims = _stills(app, body)
    import numpy as np

    px = np.asarray(ims[2].convert("RGB").resize((96, 54))).reshape(-1, 3).astype(int)
    red = int(((px[:, 0] > 150) & (px[:, 1] < 110)).sum())
    assert red > 50


def test_unknown_look_and_missing_scene_are_refused(cache):
    body, _ = _run(cache, {"look": "oil_sketch", "scene": mf.scene("title_card", {"big": "x"})}, {})
    assert body["status"] == "failed"
    body, _ = _run(cache, {"look": "maps"}, {})
    assert body["status"] == "failed"


# ---------------------------------------------------------------- extra checks


def _spans(scenes):
    return tl.spans([s["t0"] for s in scenes], scenes[-1]["t1"])


def test_sections_check_passes_for_good_scenes_and_names_each_problem():
    good = [cf.scene("clip", {"side": "A", "section": "Step 1", "speed": 1.7}, 1, 4.0, t0=0.0), cf.scene("split", {"a": {"side": "A", "section": "Step 3 — gears"}, "b": {"side": "B", "section": "Finished"}}, 2, 6.0, t0=4.0)]
    assert qc_looks.section_problems(good, _spans(good), cf.sides()) == []
    bad = [
        cf.scene("clip", {"side": "A"}, 1, 3.0, t0=0.0),
        cf.scene("clip", {"side": "A", "section": "Nope"}, 2, 3.0, t0=3.0),
        cf.scene("clip", {"side": "C", "section": "Step 1"}, 3, 3.0, t0=6.0),
    ]
    sides = cf.sides() + [{"slot": "B2"}]
    sides[1]["sections"].append({"name": "Past the end", "t0": 10.0, "t1": 30.0})
    bad.append(cf.scene("split", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Past the end"}}, 4, 3.0, t0=9.0))
    probs = qc_looks.section_problems(bad, _spans(bad), sides)
    assert any("pick a section" in p for p in probs)
    assert any("“Nope” is not marked" in p for p in probs)
    assert any("side C has no recording" in p for p in probs)
    assert any("outside the recording" in p for p in probs)
    checks = qc_looks.run(bad, _spans(bad), {"look": "cards", "sides": sides})
    assert checks[0]["key"] == "sections" and not checks[0]["ok"]


WORDS = [["Same", 0.0, 0.3], ["prompt.", 0.32, 0.8], ["Same", 1.0, 1.2], ["model.", 1.25, 1.7], ["Two", 2.0, 2.2], ["tools.", 2.25, 2.8]]


def test_hook_captions_must_match_the_words_and_pop_on_them():
    ok = [cf.scene("hook", {"a": {"side": "A", "section": "Step 1"}, "b": {"side": "B", "section": "Step 1"}, "captions": [{"text": "same prompt.", "at": 0.0}, {"text": "Same model.", "at": 1.0}]}, 1, 4.0)]
    assert qc_looks.hook_problems(ok, _spans(ok), WORDS) == []
    wrong = [cf.scene("hook", {"captions": [{"text": "different words", "at": 0.0}, {"text": "two tools.", "at": 2.12}]}, 1, 4.0)]
    probs = qc_looks.hook_problems(wrong, _spans(wrong), WORDS)
    assert any("not what the voice says" in p for p in probs)
    assert any("does not pop on a word" in p for p in probs)
    checks = {c["key"]: c for c in qc_looks.run(ok, _spans(ok), {"look": "cards", "sides": cf.sides()})}
    assert checks["hook_words"]["ok"] and checks["hook_words"].get("skipped")  # no word timings sent
    checks = {c["key"]: c for c in qc_looks.run(wrong, _spans(wrong), {"look": "cards", "sides": cf.sides(), "words": WORDS})}
    assert not checks["hook_words"]["ok"]


def test_maps_checks_quote_sources_and_label_fit():
    scenes = [
        {**mf.scene("quote_card", {"quote": "Words.", "source": "Diary, 1902"}, 1), "t0": 0.0, "t1": 3.0},
        {**mf.scene("quote_card", {"quote": "No source here."}, 2), "t0": 3.0, "t1": 6.0, "idx": 2},
        {**mf.scene("map_region", {"regions": ["France"], "label": mf.LONG}, 3), "t0": 6.0, "t1": 9.0, "idx": 3},
    ]
    scenes[0]["idx"] = 1
    checks = {c["key"]: c for c in qc_looks.run(scenes, _spans(scenes), {"look": "maps"})}
    assert not checks["quote_sources"]["ok"] and "scene 2" in checks["quote_sources"]["line"]
    assert not checks["map_labels"]["ok"] and "too long" in checks["map_labels"]["line"]
    good = scenes[:1]
    checks = {c["key"]: c for c in qc_looks.run(good, _spans(good), {"look": "maps"})}
    assert checks["quote_sources"]["ok"] and checks["map_labels"]["ok"]


def test_doodle_gets_no_extra_checks():
    sc = rf.scenes()
    assert qc_looks.run(sc, _spans(sc), {"look": "doodle"}) == []
