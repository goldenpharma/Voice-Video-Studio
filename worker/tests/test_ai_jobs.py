"""Phase 11 task 3: ai.picture / ai.clip / ai.key_test jobs on the mock adapter (AI_MOCK=1, no paid calls), the shared
AI scene drawing (moves, clip hold, doodle photo card) and a fixture film in the AI-painted look with a mock picture and
a mock clip that renders end to end and passes every automatic check.
"""

from __future__ import annotations

import io
import json

import numpy as np
import pytest
from PIL import Image

from studio_worker.common.protocol import derive_keys, seal
from studio_worker.common.runner import run_job
from studio_worker.jobs import ai as ai_jobs
from studio_worker.render import encode, engines, footage
from studio_worker.render.engines import shared
from studio_worker.render.timeline import FPS, H, W
from studio_worker.scenes.schema import validate_spec
from tests import looks_plans as lp
from tests import render_fixtures as rf
from tests import snap
from tests.fake_app import FakeApp

SECRET = "a" * 64
JOB = "11111111-2222-4333-8444-aaaaaaaaaaaa"


def _run(job_type: str, data: dict, app: FakeApp, tmp_path, keys: dict | None = None):
    req = {
        "job_id": JOB,
        "type": job_type,
        "compute": "cpu",
        "input": data,
        "sealed_keys": seal(derive_keys(SECRET).seal, JOB, keys) if keys else None,
        "callback_base": "https://app.test/api/worker",
    }
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")


@pytest.fixture()
def mock_ai(monkeypatch):
    monkeypatch.setenv("AI_MOCK", "1")


def _file(app: FakeApp, path: str) -> bytes:
    return app.storage[path]


# ---------------------------------------------------------------- jobs


def test_one_picture_is_painted_uploaded_and_priced(tmp_path, mock_ai):
    app = FakeApp(SECRET)
    body = _run("ai.picture", {"items": [{"generation_id": "g1", "scene_id": "s1", "prompt": "a lighthouse keeper and his dog on the rocks at dusk"}], "price_usd": 0.005, "usd_inr_rate": 95}, app, tmp_path)
    assert body["status"] == "done", body
    item = body["result"]["items"][0]
    assert item["status"] == "done" and item["generation_id"] == "g1"
    im = Image.open(io.BytesIO(_file(app, item["path"])))
    assert im.size == ai_jobs.PICTURE_SIZE
    assert {f["kind"] for f in body["files"]} == {"ai_picture", "ai_preview"}
    assert body["usage"]["cost_usd"] == pytest.approx(0.005) and body["usage"]["cost_inr"] == pytest.approx(0.48, abs=0.01)


def test_people_faces_and_animals_are_never_a_problem():
    for prompt in ("a crowd of people cheering", "close-up of a woman's face", "a tiger in tall grass", "children and a puppy"):
        assert ai_jobs.prompt_problem(prompt, []) is None


def test_a_batch_keeps_going_past_a_refusal_and_reports_only_what_was_made(tmp_path, mock_ai):
    app = FakeApp(SECRET)
    items = [
        {"generation_id": "g1", "prompt": "an old harbour at night"},
        {"generation_id": "g2", "prompt": "mock-refuse this one"},
        {"generation_id": "g3", "prompt": "a market street in the rain"},
    ]
    body = _run("ai.picture", {"items": items, "price_usd": 0.005, "usd_inr_rate": 95}, app, tmp_path)
    assert body["status"] == "done", body
    got = {i["generation_id"]: i for i in body["result"]["items"]}
    assert got["g1"]["status"] == got["g3"]["status"] == "done"
    assert got["g2"] == {"generation_id": "g2", "scene_id": None, "status": "refused", "code": "provider_refused"}
    assert body["result"]["made"] == 2 and body["usage"]["units"] == 2
    assert body["usage"]["cost_usd"] == pytest.approx(0.01)


def test_spend_is_recorded_as_it_goes_when_a_batch_fails_midway(tmp_path, mock_ai, monkeypatch):
    """Phase 11 fix: picture 3 of 5 breaks the job; the 2 already made are still charged (usage shows 2)."""
    from studio_worker.assets import media

    real = media.open_image
    calls = {"n": 0}

    def flaky(path):
        calls["n"] += 1
        if calls["n"] == 3:
            raise ai_jobs.JobError("bad_image", "unreadable")
        return real(path)

    monkeypatch.setattr(media, "open_image", flaky)
    app = FakeApp(SECRET)
    items = [{"generation_id": f"g{k}", "prompt": f"a quiet street number {k} at dusk"} for k in range(1, 6)]
    body = _run("ai.picture", {"items": items, "price_usd": 0.005, "usd_inr_rate": 95}, app, tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "provider_failed"
    assert body["usage"]["units"] == 2
    assert body["usage"]["cost_usd"] == pytest.approx(0.01)


def test_a_real_product_in_the_prompt_is_refused_before_sending(tmp_path, mock_ai):
    app = FakeApp(SECRET)
    body = _run("ai.picture", {"items": [{"generation_id": "g1", "prompt": "a Nokia 3310 on a wooden desk"}], "products": ["Nokia 3310"]}, app, tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "product_named"
    assert not body.get("files")


def test_a_clip_is_made_full_size_without_sound(tmp_path, mock_ai):
    app = FakeApp(SECRET)
    body = _run("ai.clip", {"generation_id": "g9", "scene_id": "s4", "prompt": "waves rolling onto a beach at sunrise", "seconds": 4, "price_usd_per_second": 0.06, "usd_inr_rate": 95}, app, tmp_path)
    assert body["status"] == "done", body
    r = body["result"]
    assert (r["width"], r["height"]) == (1920, 1080) and round(r["fps"]) == 30
    assert r["duration_seconds"] == pytest.approx(4, abs=0.1)
    assert body["usage"]["cost_usd"] == pytest.approx(0.24) and body["usage"]["cost_inr"] == pytest.approx(22.8)
    out = tmp_path / "clip.mp4"
    out.write_bytes(_file(app, r["path"]))
    assert encode.durations(out)[1] in (None, 0, 0.0)  # no sound track


def test_clip_length_is_kept_to_4_to_8_seconds(tmp_path, mock_ai):
    app = FakeApp(SECRET)
    body = _run("ai.clip", {"prompt": "fog over a valley", "seconds": 30}, app, tmp_path)
    assert body["result"]["duration_seconds"] == pytest.approx(8, abs=0.1)


def test_without_a_key_nothing_is_sent(tmp_path, monkeypatch):
    monkeypatch.delenv("AI_MOCK", raising=False)
    app = FakeApp(SECRET)
    body = _run("ai.picture", {"items": [{"generation_id": "g1", "prompt": "a quiet street"}]}, app, tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "missing_key"


def test_key_test_on_the_mock(tmp_path, mock_ai):
    body = _run("ai.key_test", {}, FakeApp(SECRET), tmp_path)
    assert body["status"] == "done" and body["result"]["ok"] is True


# ---------------------------------------------------------------- drawing


def _picture(path, w=1344, h=768):
    yy, xx = np.mgrid[0:h, 0:w]
    arr = np.stack([xx * 255 // w, yy * 255 // h, np.full_like(xx, 120)], axis=-1).astype(np.uint8)
    Image.fromarray(arr).save(path)
    return str(path)


@pytest.mark.parametrize("move", shared.AI_MOVES)
def test_every_move_covers_the_frame_and_moves(tmp_path, move):
    scene = {"id": "p", "kind": "ai_picture", "spec": {"prompt": "x", "move": move}, "slots": {"main": {"file": "pic", "asset_id": "a1"}}}
    m = shared.load_ai(scene, {"pic": _picture(tmp_path / "p.png")}, {})
    assert m is not None and m.move == move
    a, b = shared.ai_frame(m, 0.0, 4.0), shared.ai_frame(m, 1.5 if move == "sway" else 3.9, 4.0)
    assert a.shape == b.shape == (H, W, 3)
    assert float(np.abs(a - b).mean()) > 0.5


def _clip_frames(tmp_path, seconds=2.0):
    src = tmp_path / "c.mp4"
    import subprocess

    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=size=1920x1080:rate=30:duration={seconds}", "-pix_fmt", "yuv420p", str(src)], check=True)
    return footage.extract(src, "ai-test-clip", width=footage.AI_WIDTH)


def test_a_clip_plays_once_then_holds_its_last_frame_with_a_gentle_push_in(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKER_RENDER_CACHE", str(tmp_path / "cache"))
    folder = _clip_frames(tmp_path)
    scene = {"id": "c", "kind": "ai_clip", "spec": {"prompt": "x"}, "slots": {"main": {"file": "clip", "asset_id": "c1"}}}
    m = shared.load_ai(scene, {}, {shared.ai_footage_name("clip"): str(folder)})
    assert m is not None and m.clip.size[0] == 1920
    last = (m.clip.count - 1) / 15
    held_start = shared.ai_frame(m, last + 0.01, 6.0)
    held_end = shared.ai_frame(m, 6.0, 6.0)
    assert float(np.abs(held_start - shared.ai_frame(m, last, 6.0)).mean()) < 3  # the last frame, held
    assert float(np.abs(held_end - held_start).mean()) > 1  # ...pushing in slowly
    assert m.clip.read and max(m.clip.read) <= last + 1e-3  # never past the clip's end


def test_doodle_shows_a_picture_in_a_photo_card_by_default_and_full_screen_when_asked(tmp_path):
    files = {"pic": _picture(tmp_path / "p.png")}
    eng = engines.make(engines.Project(look="doodle", files=files))
    base = {"id": "d", "idx": 1, "chapter_no": 1, "kind": "ai_picture", "slots": {"main": {"file": "pic", "asset_id": "a1"}}}
    card = eng.prepare({**base, "spec": {"prompt": "x"}}, 90)
    assert card.ai is None and card.items  # a photo card on paper
    full = eng.prepare({**base, "spec": {"prompt": "x", "frame": "full", "move": "pull_out"}}, 90)
    assert full.ai is not None and not full.items
    f = eng.frame(full, 45)
    assert f.shape == (H, W, 3)


@pytest.mark.parametrize("look", ["cards", "maps", "painted"])
def test_other_looks_show_the_picture_full_screen(tmp_path, look):
    files = {"pic": _picture(tmp_path / "p.png")}
    eng = engines.make(engines.Project(look=look, files=files))
    sc = {"id": "d", "idx": 1, "chapter_no": 1, "kind": "ai_picture", "spec": {"prompt": "x"}, "slots": {"main": {"file": "pic", "asset_id": "a1"}}}
    prep = eng.prepare(sc, 90)
    assert prep.ai is not None
    assert eng.frame(prep, 45).shape == (H, W, 3)


def test_a_scene_not_painted_yet_shows_a_quiet_panel_in_every_look():
    for look in engines.LOOKS:
        eng = engines.make(engines.Project(look=look))
        prep = eng.prepare({"id": "n", "idx": 1, "chapter_no": 1, "kind": "ai_clip", "spec": {"prompt": "x"}}, 60)
        assert eng.frame(prep, 30).shape == (H, W, 3)


# ---------------------------------------------------------------- the fixture film


PAINTED_CHAPTERS = [{"no": 1, "title": "The Harbour", "t0": 0.0}, {"no": 2, "title": "The Storm", "t0": 11.0}]


def painted_plan() -> list[dict]:
    pic = {"main": {"asset_id": "ap1", "file": "pic"}}
    clip = {"main": {"asset_id": "ac1", "file": "clip"}}
    rows = [
        ("title_card", {"big": "The Lost Harbour", "sub": "A story told in paint"}, 1, None),
        ("ai_picture", {"prompt": "an old fishing harbour at dawn, boats and gulls", "move": "push_in", "caption": "Every morning the boats went out"}, 1, pic),
        ("ai_clip", {"prompt": "waves rolling into the harbour wall", "seconds": 4}, 1, clip),
        ("text_card", {"text": [{"text": "Then the storm came", "role": "big"}, {"text": "October 1953", "role": "caption"}]}, 2, None),
        ("ai_picture", {"prompt": "a fisherman and his dog watching the storm", "move": "pan_left"}, 2, pic),
        ("ai_picture", {"prompt": "the harbour after the storm", "move": "sway", "caption": "Nothing was the same"}, 2, pic),
    ]
    out = lp._scenes("painted", [(k, s, c) for k, s, c, _ in rows])
    for sc, (_, _, _, slots) in zip(out, rows):
        if slots:
            sc["slots"] = slots
    return out


def test_painted_fixture_plan_fits_the_real_schemas():
    for sc in painted_plan():
        assert validate_spec("painted", sc["kind"], sc["spec"]) is None, (sc["kind"], validate_spec("painted", sc["kind"], sc["spec"]))


def test_painted_film_with_a_mock_picture_and_clip_renders_and_passes_qc(tmp_path, monkeypatch, mock_ai):
    monkeypatch.setenv("WORKER_RENDER_CACHE", str(tmp_path / "cache"))
    monkeypatch.setenv("WORKER_RENDER_PROCS", "4")
    made = FakeApp(SECRET)
    pic = _run("ai.picture", {"items": [{"generation_id": "g1", "prompt": "an old fishing harbour at dawn"}]}, made, tmp_path)
    clip = _run("ai.clip", {"prompt": "waves rolling into the harbour wall", "seconds": 4}, made, tmp_path)
    assert pic["status"] == clip["status"] == "done"

    app = FakeApp(SECRET)
    (tmp_path / "in").mkdir()
    voice = rf.voice(tmp_path / "in" / "voice.wav")
    inputs = {"pic": ("png", made.storage[pic["result"]["items"][0]["path"]]), "clip": ("mp4", made.storage[clip["result"]["path"]]), "voice": ("wav", voice.read_bytes())}
    urls = {}
    for key, (ext, data) in inputs.items():
        store = f"projects/p/in/{key}.{ext}"
        app.files[store] = data
        urls[key] = f"https://app.test/files/{store}"
    data = {"render_id": "r1", "look": "painted", "scenes": painted_plan(), "duration": rf.DURATION, "pauses": rf.PAUSES, "sound": {"sfx_enabled": False}, "min_seconds": 10, "file_urls": urls, "chapters": PAINTED_CHAPTERS, "channel_name": "The Vanishing Road"}
    req = {"job_id": JOB, "type": "render.full", "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    assert body["status"] == "done", body
    f = next(f for f in body["files"] if f["kind"] == "render_full")
    out = tmp_path / "out.mp4"
    out.write_bytes(app.storage[f["path"]])
    v, a = encode.durations(out)
    assert abs(v - 20.0) < 0.001 and abs(v - a) <= 0.05
    assert encode.frame_count(out) == int(20 * FPS)
    checks = {c["key"]: c for c in body["result"]["auto_checks"]}
    assert all(c["ok"] for c in checks.values()), [c for c in checks.values() if not c["ok"]]
    assert checks["labels"]["ok"]
    sheet = next(f for f in body["files"] if f["kind"] == "render_sheet")
    snap.check(Image.open(io.BytesIO(app.storage[sheet["path"]])).convert("RGB"), "film_painted", tolerance=3.0)
    assert "AI" not in json.dumps([sc["spec"].get("caption", "") for sc in painted_plan()])
