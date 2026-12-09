"""Phase 9 task 8: background music jobs — ElevenLabs Music on a mock transport (no live calls) and the mock tune."""

from __future__ import annotations

import io
import json
import wave

import httpx
import numpy as np
import pytest

from studio_worker.common.protocol import derive_keys, seal
from studio_worker.common.runner import run_job
from studio_worker.jobs import music
from tests.fake_app import FakeApp

SECRET = "m" * 64
JOB = "11111111-2222-4333-8444-cccccccccccc"
FAKE_KEY = "sk_test_music_000000000000"


def _wav_bytes(seconds: float) -> bytes:
    t = np.arange(int(seconds * 48000)) / 48000
    x = (0.2 * np.sin(2 * np.pi * 220 * t) * 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(48000)
        w.writeframes(x.tobytes())
    return buf.getvalue()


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
def eleven(monkeypatch):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, content=_wav_bytes(30), headers={"content-type": "audio/mpeg"})

    monkeypatch.delenv("MUSIC_MOCK", raising=False)
    monkeypatch.setattr(music, "HTTP_FACTORY", lambda: httpx.Client(transport=httpx.MockTransport(handler)))
    return seen


def test_generate_asks_for_an_instrumental_and_reports_the_real_cost(tmp_path, eleven):
    app = FakeApp(SECRET)
    body = _run("music.generate", {"track_id": "t1", "prompt": "calm piano, slow", "seconds": 30, "price_usd_per_minute": 0.5}, app, tmp_path, {music.KEY: FAKE_KEY})
    assert body["status"] == "done", body
    sent = json.loads(eleven[0].content)
    assert sent["force_instrumental"] is True and sent["music_length_ms"] == 30000
    assert "Instrumental only" in sent["prompt"]
    assert eleven[0].headers["xi-api-key"] == FAKE_KEY
    assert body["usage"]["cost_usd"] == pytest.approx(0.25)
    assert body["result"]["duration_seconds"] == pytest.approx(30, abs=0.1)
    assert any(f["kind"] == "music_track" for f in body["files"])
    assert FAKE_KEY not in json.dumps(app.calls)


def test_generate_length_is_clamped_to_30_to_120_seconds(tmp_path, eleven):
    app = FakeApp(SECRET)
    _run("music.generate", {"prompt": "drums", "seconds": 900}, app, tmp_path, {music.KEY: FAKE_KEY})
    assert json.loads(eleven[0].content)["music_length_ms"] == 120000


def test_prompt_hitting_a_content_rule_is_refused_before_any_call(tmp_path, eleven):
    app = FakeApp(SECRET)
    body = _run("music.generate", {"prompt": "casino gambling night"}, app, tmp_path, {music.KEY: FAKE_KEY})
    assert body["status"] == "failed" and body["error_code"] == "content_blocked"
    assert eleven == []


def test_mock_mode_makes_a_track_without_a_key(tmp_path, monkeypatch):
    monkeypatch.setenv("MUSIC_MOCK", "1")
    app = FakeApp(SECRET)
    body = _run("music.generate", {"prompt": "soft ambient pads", "seconds": 30}, app, tmp_path)
    assert body["status"] == "done", body
    assert body["result"]["duration_seconds"] == pytest.approx(30, abs=0.1)


def test_ingest_reads_an_uploaded_track_and_refuses_silence(tmp_path):
    app = FakeApp(SECRET)
    app.files["projects/p/music/a.wav"] = _wav_bytes(12)
    body = _run("music.ingest", {"track_id": "t2", "ext": "wav", "file_urls": {"track": "https://app.test/files/projects/p/music/a.wav"}}, app, tmp_path)
    assert body["status"] == "done", body
    assert body["result"]["duration_seconds"] == pytest.approx(12, abs=0.1)
    assert body["result"]["lufs"] is not None

    app2 = FakeApp(SECRET)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(48000)
        w.writeframes(b"\x00\x00" * 48000 * 3)
    app2.files["projects/p/music/b.wav"] = buf.getvalue()
    body2 = _run("music.ingest", {"ext": "wav", "file_urls": {"track": "https://app.test/files/projects/p/music/b.wav"}}, app2, tmp_path / "2")
    assert body2["status"] == "failed" and body2["error_code"] == "music_unreadable"
