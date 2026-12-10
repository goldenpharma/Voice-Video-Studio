"""Phase 13 task 2: edit.ingest hears every word (fillers kept and marked), finds the pauses and makes the proxy."""

import json
import subprocess

import pytest

from studio_worker.align import transcribe as tr
from studio_worker.common.runner import run_job
from tests import audio_fixtures as fx
from tests.edit_fixtures import recording
from tests.fake_app import FakeApp

SECRET = "c3" * 32
JOB = "11111111-2222-4333-8444-bbbbbbbbbbbb"


def req(data):
    return {"job_id": JOB, "type": "edit.ingest", "compute": "gpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}


@pytest.fixture(autouse=True)
def _mock(monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")


def test_ingest_finds_planted_fillers_and_the_long_pause(tmp_path, monkeypatch):
    sentences = ["So um this works.", "Then uh it you know ends."]
    samples, spoken, starts = fx.speech(sentences, pause=3.0)
    monkeypatch.setattr(tr, "MOCK_WORDS", spoken)
    rec = recording(tmp_path, samples)
    app = FakeApp(SECRET)
    app.files["tools/edit/rec.mp4"] = rec.read_bytes()
    body = run_job(req({"edit_id": "e1", "language": "en-US", "file_urls": {"source": "https://app.test/files/tools/edit/rec.mp4"}}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    assert body["status"] == "done", body
    r = body["result"]
    assert [w["w"] for w in r["words"]] == spoken
    fillers = {w["w"]: (w.get("f"), w.get("fn")) for w in r["words"] if w.get("f")}
    assert fillers == {"um": ("um", 1), "uh": ("uh", 1), "you": ("you know", 2)}
    # The 3-second pause between the sentences is found as one pause after the last word of sentence 1.
    long = [p for p in r["pauses"] if p["e"] - p["s"] > 2.5]
    assert len(long) == 1
    assert long[0]["i"] == len(sentences[0].split()) - 1
    assert long[0]["s"] >= r["words"][long[0]["i"]]["e"] - 0.01
    assert long[0]["e"] <= r["words"][long[0]["i"] + 1]["s"] + 0.01
    assert r["has_video"] is True and r["width"] == 320 and r["fps"] == pytest.approx(30)
    assert r["duration"] == pytest.approx(len(samples) / fx.RATE, abs=0.06)
    assert r["fingerprint"].startswith(f"{rec.stat().st_size}:")
    kinds = sorted(f["kind"] for f in body["files"])
    assert kinds == ["edit_peaks", "edit_poster", "edit_proxy"]
    # The proxy is 720p at most with a keyframe every half second.
    proxy = tmp_path / "proxy.mp4"
    proxy.write_bytes(app.storage[r["proxy_path"]])
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey", "-show_entries", "frame=pts_time", "-of", "json", str(proxy)], capture_output=True, check=True)
    keys = [float(f["pts_time"]) for f in json.loads(out.stdout)["frames"]]
    assert max(b - a for a, b in zip(keys, keys[1:])) <= 0.55
    progress = [b.get("message") for route, b in app.calls if route == "progress"]
    assert any(m and m.startswith("Listening — ") and " of 1 minute" in m for m in progress)


def test_audio_only_recording_gets_an_audio_proxy(tmp_path, monkeypatch):
    samples, spoken, _ = fx.speech(["Hello there friend."])
    monkeypatch.setattr(tr, "MOCK_WORDS", spoken)
    app = FakeApp(SECRET)
    app.files["tools/edit/a.wav"] = fx.wav(samples)
    body = run_job(req({"file_urls": {"source": "https://app.test/files/tools/edit/a.wav"}}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done", body
    assert body["result"]["has_video"] is False
    assert body["result"]["proxy_path"].endswith(".m4a")
    assert sorted(f["kind"] for f in body["files"]) == ["edit_peaks", "edit_proxy"]


def test_silent_file_says_no_speech(tmp_path):
    app = FakeApp(SECRET)
    app.files["tools/edit/s.wav"] = fx.wav(fx.silence(3.0))
    body = run_job(req({"file_urls": {"source": "https://app.test/files/tools/edit/s.wav"}}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "failed"
    assert body["error_code"] == "no_speech"


def test_keep_words_makes_only_the_preview_copy(tmp_path, monkeypatch):
    """A built video or the same file uploaded again: no listening, the words and cuts already saved are kept."""
    samples, _, _ = fx.speech(["One two three."], pause=1.0)
    rec = recording(tmp_path, samples)
    app = FakeApp(SECRET)
    app.files["tools/edit/rec.mp4"] = rec.read_bytes()
    called = []
    monkeypatch.setattr(tr, "transcribe", lambda *a, **k: called.append(1) or ([], "x"))
    body = run_job(req({"edit_id": "e1", "keep_words": True, "file_urls": {"source": "https://app.test/files/tools/edit/rec.mp4"}}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    assert body["status"] == "done", body
    r = body["result"]
    assert called == [] and r["words"] is None and r["pauses"] is None and r["keep_words"] is True
    assert r["fingerprint"].startswith(f"{rec.stat().st_size}:")
    assert sorted(f["kind"] for f in body["files"]) == ["edit_peaks", "edit_poster", "edit_proxy"]
