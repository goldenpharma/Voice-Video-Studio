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
    assert {f["kind"] for f in body["files"]} == {"render_full", "render_frame", "render_sheet", "scene_thumb"}
    # Phase 12: one 320×180 late frame per scene and the hash each scene was built from.
    assert [t["scene_idx"] for t in r["thumbs"]] == [1, 2, 3, 4, 5, 6]
    from PIL import Image
    import io as _io

    thumb = Image.open(_io.BytesIO(app.storage[r["thumbs"][0]["path"]]))
    assert thumb.size == (320, 180) and len(app.storage[r["thumbs"][0]["path"]]) < 40_000
    assert r["scene_hashes"] == {s["id"]: s["spec_hash"] for s in rf.scenes()}
    assert "_late_frames" not in r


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


# ---------------------------------------------------------------- Phase 12: remix (sound only)


def _video_md5(path) -> str:
    import subprocess

    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:v:0", "-c", "copy", "-f", "md5", "-"], capture_output=True, check=True)
    return r.stdout.decode().strip()


def test_remix_keeps_the_picture_bit_for_bit_and_passes_loudness(env):
    tmp_path, files, voice = env
    first, app = request(tmp_path, files, voice)
    assert first["status"] == "done", first
    before = tmp_path / "before.mp4"
    before.write_bytes(saved(app, first, "render_full"))
    music = tmp_path / "in" / "music.wav"
    from studio_worker.voice import audio as va
    import numpy as np

    t = np.arange(int(25 * va.RATE)) / va.RATE
    va.write_wav(music, (0.3 * np.sin(2 * np.pi * 220 * t)).astype(np.float32))
    edited = copy.deepcopy(rf.scenes())
    edited[3]["spec"]["sfx"] = [{"name": "thud", "at": 0.5}]
    body, app2 = request(
        tmp_path,
        {**files, "video": str(before), "music": str(music)},
        voice,
        job_type="render.remix",
        scenes=edited,
        extra={"kind": "full", "sound": {"sfx_enabled": True, "sfx_level_db": -16, "music": {"file": "music", "under_db": -20, "fade_in": 2, "fade_out": 3, "loop": True}}},
    )
    assert body["status"] == "done", body
    r = body["result"]
    assert r["remix"] is True and r["scenes_drawn"] == 0
    after = tmp_path / "after.mp4"
    after.write_bytes(saved(app2, body, "render_full"))
    assert _video_md5(after) == _video_md5(before)
    from studio_worker.align.measure import loudness

    loud = loudness(after)
    assert -15.0 <= loud.lufs <= -13.0 and loud.true_peak_db <= -1.4, loud
    v, a = encode.durations(after)
    assert abs(v - a) <= 0.05
    checks = {c["key"]: c for c in r["auto_checks"]}
    assert checks["loudness"]["ok"] and checks["av_sync"]["ok"]
    assert {f["kind"] for f in body["files"]} == {"render_full"}


def test_remix_refuses_when_the_scene_timing_changed(env):
    tmp_path, files, voice = env
    first, app = request(tmp_path, files, voice)
    before = tmp_path / "before.mp4"
    before.write_bytes(saved(app, first, "render_full"))
    body, _ = request(tmp_path, {**files, "video": str(before)}, voice, job_type="render.remix", extra={"kind": "full", "duration": 25.0})
    assert (body["status"], body["error_code"]) == ("failed", "bad_input")


def _gray_frame(path, at: float):
    import subprocess

    import numpy as np

    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{at}", "-i", str(path), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).astype(np.int16)


def test_burned_captions_use_the_caption_fixes_and_keep_sync(env):
    """Phase 13 wires the Phase 12 caption fixes into burned-in captions: the app sends the fixed words, the worker
    draws them over the finished picture; frame count, sync and loudness are unchanged."""
    tmp_path, files, voice = env
    words = [{"w": w, "s": 1.0 + k * 0.4, "e": 1.3 + k * 0.4} for k, w in enumerate("the phone that broke itself".split())]
    style = {"mode": "line", "font": "Inter-SemiBold", "size": 60, "color": "#FFFFFF", "outline": {"color": "#000000", "width": 4}, "position": "bottom", "words_per_cue": 8}
    fixed = [dict(w) for w in words]
    fixed[1]["w"] = "HANDSET"
    plain, app1 = request(tmp_path, files, voice, extra={"captions": {"burn": True, "style": style, "options": {}, "words": words}})
    fix, app2 = request(tmp_path, files, voice, extra={"captions": {"burn": True, "style": style, "options": {}, "words": fixed}})
    off, app3 = request(tmp_path, files, voice)
    for body in (plain, fix, off):
        assert body["status"] == "done", body
    paths = {}
    for name, body, app in (("plain", plain, app1), ("fix", fix, app2), ("off", off, app3)):
        p = tmp_path / f"{name}.mp4"
        p.write_bytes(saved(app, body, "render_full"))
        paths[name] = p
        v, a = encode.durations(p)
        assert abs(v - a) <= 0.05 and encode.frame_count(p) == 600
    at = 1.9
    assert float(abs(_gray_frame(paths["plain"], at) - _gray_frame(paths["off"], at)).mean()) > 0.5  # captions drawn
    assert float(abs(_gray_frame(paths["plain"], at) - _gray_frame(paths["fix"], at)).max()) > 60  # the fixed word shows
    assert float(abs(_gray_frame(paths["off"], 0.5) - _gray_frame(paths["plain"], 0.5)).mean()) < 0.5  # nothing before the words
