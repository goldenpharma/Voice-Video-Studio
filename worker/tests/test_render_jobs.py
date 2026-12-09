"""Phase 9 task 6: parallel scene render, cache by content, join; render.sample / render.full on the 20-second fixture.

Real small renders with the real ffmpeg; picture and sound lengths and loudness are measured, not assumed.
"""

from __future__ import annotations

import copy

import pytest

from studio_worker.common.runner import run_job
from studio_worker.render import encode
from tests import render_fixtures as rf
from tests.fake_app import FakeApp

SECRET = "e" * 64
JOB = "11111111-2222-4333-8444-bbbbbbbbbbbb"


@pytest.fixture()
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKER_RENDER_CACHE", str(tmp_path / "cache"))
    monkeypatch.setenv("WORKER_RENDER_PROCS", "4")
    files = rf.photos(tmp_path / "in")
    voice = rf.voice(tmp_path / "in" / "voice.wav")
    return tmp_path, files, voice


def request(tmp_path, files, voice, job_type="render.full", scenes=None, extra=None):
    app = FakeApp(SECRET)
    urls = {}
    for key, path in {**files, "voice": str(voice)}.items():
        store = f"projects/p/in/{key}{path[path.rfind('.'):]}"
        app.files[store] = open(path, "rb").read()
        urls[key] = f"https://app.test/files/{store}"
    data = {
        "render_id": "r1",
        "look": "doodle",
        "scenes": scenes or rf.scenes(),
        "chapters": rf.CHAPTERS,
        "channel_name": "Handset Graveyard",
        "character_style": "stick",
        "duration": rf.DURATION,
        "pauses": rf.PAUSES,
        "sound": {"sfx_enabled": True, "sfx_level_db": -20},
        "min_seconds": 10,
        "file_urls": urls,
        **(extra or {}),
    }
    req = {"job_id": JOB, "type": job_type, "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    return body, app


def saved(app, body, kind):
    f = next(f for f in body["files"] if f["kind"] == kind)
    return app.storage[f["path"]]


def test_full_render_picture_and_sound_match_within_0_05_s_and_loudness_is_minus_14(env):
    tmp_path, files, voice = env
    body, app = request(tmp_path, files, voice)
    assert body["status"] == "done", body
    r = body["result"]
    assert r["frames_total"] == 600 and r["scenes_drawn"] == 6 and r["scenes_reused"] == 0
    # Measured again here from the uploaded file, not taken from the result.
    out = tmp_path / "out.mp4"
    out.write_bytes(saved(app, body, "render_full"))
    v, a = encode.durations(out)
    assert abs(v - 20.0) < 0.001
    assert abs(v - a) <= 0.05, (v, a)
    assert encode.frame_count(out) == 600
    from studio_worker.align.measure import loudness

    loud = loudness(out)
    assert -15.0 <= loud.lufs <= -13.0, loud
    assert loud.true_peak_db <= -1.4, loud
    checks = {c["key"]: c for c in r["auto_checks"]}
    assert all(c["ok"] for c in checks.values()), [c for c in checks.values() if not c["ok"]]
    assert "within 0.05 s" in checks["av_sync"]["line"]
    assert len(r["frames"]) == 16 and r["sheet_path"]
    assert {f["kind"] for f in body["files"]} == {"render_full", "render_frame", "render_sheet"}


def test_changing_one_scene_redraws_only_that_scene(env, caplog):
    tmp_path, files, voice = env
    first, _ = request(tmp_path, files, voice)
    assert first["result"]["scenes_drawn"] == 6
    scenes = copy.deepcopy(rf.scenes())
    scenes[2]["spec"]["text"][0]["text"] = "$31.0B"
    second, _ = request(tmp_path, files, voice, scenes=scenes)
    assert second["status"] == "done", second
    assert (second["result"]["scenes_drawn"], second["result"]["scenes_reused"]) == (1, 5)


def test_sample_stops_at_its_end_and_may_show_photo_missing(env):
    tmp_path, files, voice = env
    scenes = copy.deepcopy(rf.scenes())
    scenes[1]["slots"] = {}
    body, app = request(tmp_path, files, voice, job_type="render.sample", scenes=scenes, extra={"t_end": 11.0})
    assert body["status"] == "done", body
    r = body["result"]
    assert r["t_end"] == 11.0 and r["frames_total"] == 330
    out = tmp_path / "s.mp4"
    out.write_bytes(saved(app, body, "render_sample"))
    v, a = encode.durations(out)
    assert abs(v - 11.0) < 0.001 and abs(v - a) <= 0.05


def test_full_video_refuses_a_missing_photo_and_names_the_scene(env):
    tmp_path, files, voice = env
    scenes = copy.deepcopy(rf.scenes())
    scenes[1]["slots"] = {}
    body, app = request(tmp_path, files, voice, scenes=scenes)
    assert (body["status"], body["error_code"]) == ("failed", "asset_missing")
    progress = [b for r, b in app.calls if r == "progress" and b.get("detail")]
    assert progress[-1]["detail"] == {"failed_scene": 2, "code": "asset_missing"}


def test_a_long_film_renders_in_two_halves_then_joins(env):
    tmp_path, files, voice = env
    p1, app1 = request(tmp_path, files, voice, extra={"part": {"no": 1, "scene_from": 0, "scene_to": 3}})
    p2, app2 = request(tmp_path, files, voice, extra={"part": {"no": 2, "scene_from": 3, "scene_to": 6}})
    assert p1["status"] == p2["status"] == "done"
    assert p1["result"]["frames"] + p2["result"]["frames"] == 600
    halves = {}
    for i, (b, a) in enumerate(((p1, app1), (p2, app2)), start=1):
        p = tmp_path / f"half{i}.mp4"
        p.write_bytes(saved(a, b, "render_part"))
        halves[f"part{i}"] = str(p)
    body, app = request(tmp_path, {**files, **halves}, voice, job_type="render.join", extra={"parts": ["part1", "part2"]})
    assert body["status"] == "done", body
    out = tmp_path / "joined.mp4"
    out.write_bytes(saved(app, body, "render_full"))
    v, a = encode.durations(out)
    assert abs(v - 20.0) < 0.001 and abs(v - a) <= 0.05
