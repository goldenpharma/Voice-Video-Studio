"""Phase 10 tasks 9–10: fixture plans for the cards and maps looks are valid against the real schemas, the planner is told
the sides and their sections, and both films render end to end through run_job (render.full) with the real ffmpeg:
picture and sound within 0.05 s, −14 LUFS / −1.5 dBTP measured from the uploaded file, every automatic check green.
A contact sheet of each film is kept as a snapshot (tests/snapshots/film_cards.png, film_maps.png — look at them).
"""

from __future__ import annotations

import io

import pytest
from PIL import Image

from studio_worker.align.measure import loudness
from studio_worker.common.runner import run_job
from studio_worker.jobs.scenes import _look_rules, sides_block
from studio_worker.render import encode
from studio_worker.scenes.schema import validate_spec
from tests import cards_fixtures as cf
from tests import looks_plans as lp
from tests import maps_fixtures as mf
from tests import render_fixtures as rf
from tests import snap
from tests.fake_app import FakeApp

SECRET = "d" * 64
JOB = "11111111-2222-4333-8444-dddddddddddd"


@pytest.mark.parametrize("look,plan", [("cards", lp.cards_plan()), ("maps", lp.maps_plan())])
def test_fixture_plans_fit_the_real_schemas(look, plan):
    for sc in plan:
        assert validate_spec(look, sc["kind"], sc["spec"]) is None, (sc["kind"], validate_spec(look, sc["kind"], sc["spec"]))


def test_the_planner_is_told_the_sides_and_their_sections():
    block = sides_block([{"slot": "A", "name": "CLAUDE APP", "has_recording": True, "sections": [{"name": "Step 3 — gears", "t0": 14, "t1": 21.5}]}, {"slot": "B", "name": "CLAUDE CODE", "sections": []}])
    assert "- A = CLAUDE APP (recording uploaded): “Step 3 — gears” 0:14.0–0:21.5" in block
    assert "- B = CLAUDE CODE (no recording yet): no sections marked yet" in block
    rules = _look_rules("cards", {"sides": [{"slot": "A", "name": "CLAUDE APP", "sections": [{"name": "Step 1", "t0": 0, "t1": 4}]}]})
    assert "CLAUDE APP" in rules and "“Step 1”" in rules
    assert "No sides set up yet" in _look_rules("cards", {})
    assert "quote card always has a source" in _look_rules("maps", {})


def _run(tmp_path, look: str, scenes: list[dict], files: dict[str, str], extra: dict):
    app = FakeApp(SECRET)
    urls = {}
    for key, path in files.items():
        store = f"projects/p/in/{key}{path[path.rfind('.'):]}"
        app.files[store] = open(path, "rb").read()
        urls[key] = f"https://app.test/files/{store}"
    data = {"render_id": "r1", "look": look, "scenes": scenes, "duration": rf.DURATION, "pauses": rf.PAUSES, "sound": {"sfx_enabled": True, "sfx_level_db": -20}, "min_seconds": 10, "file_urls": urls, **extra}
    req = {"job_id": JOB, "type": "render.full", "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch"), app


def _measured(tmp_path, app, body):
    f = next(f for f in body["files"] if f["kind"] == "render_full")
    out = tmp_path / "out.mp4"
    out.write_bytes(app.storage[f["path"]])
    v, a = encode.durations(out)
    assert abs(v - 20.0) < 0.001
    assert abs(v - a) <= 0.05, (v, a)
    assert encode.frame_count(out) == 600
    loud = loudness(out)
    assert -15.0 <= loud.lufs <= -13.0, loud
    assert loud.true_peak_db <= -1.4, loud
    checks = {c["key"]: c for c in body["result"]["auto_checks"]}
    assert all(c["ok"] for c in checks.values()), [c for c in checks.values() if not c["ok"]]
    sheet = next(f for f in body["files"] if f["kind"] == "render_sheet")
    return checks, Image.open(io.BytesIO(app.storage[sheet["path"]])).convert("RGB")


@pytest.fixture()
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKER_RENDER_CACHE", str(tmp_path / "cache"))
    monkeypatch.setenv("WORKER_RENDER_PROCS", "4")
    return tmp_path


def test_cards_film_renders_end_to_end(env):
    a = cf.recording(env / "in" / "a.mp4", hue="blue")
    b = cf.recording(env / "in" / "b.mp4", hue="orange")
    voice = rf.voice(env / "in" / "voice.wav")
    body, app = _run(env, "cards", lp.cards_plan(), {"rec-a": str(a), "rec-b": str(b), "voice": str(voice)}, {"sides": lp.sides(), "chapters": lp.CARDS_CHAPTERS, "channel_name": "Prompt To Frame", "words": lp.WORDS})
    assert body["status"] == "done", body
    checks, sheet = _measured(env, app, body)
    assert checks["sections"]["line"].endswith("OK") and checks["hook_words"]["line"].endswith("OK")
    snap.check(sheet, "film_cards", tolerance=3.0)


def test_maps_film_renders_end_to_end(env):
    photos = mf.photos(env / "in")
    voice = rf.voice(env / "in" / "voice.wav")
    scenes = lp.maps_plan()
    scenes[5]["slots"] = {"main": {"asset_id": "as1", "file": "wide", "gate": "pass"}}
    body, app = _run(env, "maps", scenes, {**photos, "voice": str(voice)}, {"chapters": lp.MAPS_CHAPTERS, "channel_name": "The Vanishing Road"})
    assert body["status"] == "done", body
    checks, sheet = _measured(env, app, body)
    assert checks["quote_sources"]["ok"] and checks["map_labels"]["ok"]
    snap.check(sheet, "film_maps", tolerance=3.0)
