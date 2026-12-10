"""voice.splice: one sentence's audio is replaced between the pauses around it, with 20 ms crossfades."""

import numpy as np
import pytest

from studio_worker.common.runner import run_job
from studio_worker.jobs.align import crossfade_join
from studio_worker.voice import audio
from tests import audio_fixtures as fx
from tests.fake_app import FakeApp

SECRET = "b2" * 32
JOB = "11111111-2222-4333-8444-aaaaaaaaaaaa"


def req(data):
    return {"job_id": JOB, "type": "voice.splice", "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}


def test_crossfade_join_overlaps_by_20_ms():
    a = np.ones(48_000, dtype=np.float32)
    b = np.ones(48_000, dtype=np.float32)
    out = crossfade_join([a, b])
    assert len(out) == 96_000 - 960
    assert np.allclose(out, 1.0)


def test_splice_replaces_the_line_and_keeps_the_rest(tmp_path):
    samples, _, starts = fx.speech(["One two three.", "Four five six seven.", "Eight nine."], pause=0.6)
    line, _, _ = fx.speech(["New words here now please."], lead=0.3, tail=0.3)
    app = FakeApp(SECRET)
    app.files["projects/p/voiceover_wav/v.wav"] = fx.wav(samples)
    app.files["projects/p/voiceover_line/l.wav"] = fx.wav(line)
    a, b = starts[1] - 0.12, starts[2] - 0.12
    body = run_job(
        req({"voiceover_id": "v1", "sentence_index": 1, "cut": [a, b], "file_urls": {"audio": "https://app.test/files/projects/p/voiceover_wav/v.wav", "line": "https://app.test/files/projects/p/voiceover_line/l.wav"}}),
        SECRET,
        http=app.client(),
        min_interval=0,
        scratch=tmp_path,
    )
    assert body["status"] == "done", body
    r = body["result"]
    assert [f["kind"] for f in body["files"]] == ["voiceover"]
    old_len = (b - a)
    new_len = 0.12 + r["line_seconds"] + 0.2
    assert r["duration"] == pytest.approx(len(samples) / fx.RATE - old_len + new_len - 2 * 0.02, abs=0.02)
    # Five words of about 0.3 s each were kept from the new line (its silence trimmed).
    assert r["line_seconds"] == pytest.approx(5 * 0.3, abs=0.05)
    out = audio.decode(next(iter(app.storage.values())), "wav")
    assert np.allclose(out[: int(a * fx.RATE) - 2000], samples[: int(a * fx.RATE) - 2000], atol=1e-3)


def test_splice_with_a_free_voice(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    samples, _, starts = fx.speech(["One two three.", "Four five six seven.", "Eight nine."], pause=0.6)
    app = FakeApp(SECRET)
    app.files["projects/p/voiceover_wav/v.wav"] = fx.wav(samples)
    body = run_job(
        req({"cut": [starts[1] - 0.12, starts[2] - 0.12], "generate": {"provider": "kokoro", "voice": "af_heart", "text": "Four five six seven."}, "file_urls": {"audio": "https://app.test/files/projects/p/voiceover_wav/v.wav"}}),
        SECRET,
        http=app.client(),
        min_interval=0,
        scratch=tmp_path,
    )
    assert body["status"] == "done", body


def test_splice_refuses_cut_points_outside_the_audio(tmp_path):
    samples, _, _ = fx.speech(["One two three."])
    app = FakeApp(SECRET)
    app.files["projects/p/voiceover_wav/v.wav"] = fx.wav(samples)
    body = run_job(req({"cut": [0.5, 99], "file_urls": {"audio": "https://app.test/files/projects/p/voiceover_wav/v.wav"}}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "bad_input"
