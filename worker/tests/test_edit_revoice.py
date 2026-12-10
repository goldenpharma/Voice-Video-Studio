"""Phase 13 task 5: edit.revoice makes one sentence again through the Phase 4 voice interface, checks it, matches its
loudness to the speech around it (within 1 dB) and returns its words."""

import numpy as np
import pytest

from studio_worker.common.runner import run_job
from studio_worker.jobs.edit import line_words, match_level
from studio_worker.render.audio import speech_rms
from studio_worker.voice import audio as vaudio
from studio_worker.voice import mock
from tests import audio_fixtures as fx
from tests.edit_fixtures import recording
from tests.fake_app import FakeApp

SECRET = "c5" * 32
JOB = "11111111-2222-4333-8444-dddddddddddd"


@pytest.fixture(autouse=True)
def _mock(monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")


def req(data):
    return {"job_id": JOB, "type": "edit.revoice", "compute": "gpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}


def made(tmp_path, level=0.05):
    samples, spoken, _ = fx.speech(["One two three four.", "Five six seven.", "Eight nine ten eleven."], pause=0.8)
    samples = samples * (level / 0.3)  # a quiet recording: the new line has to come down to it
    rec = recording(tmp_path, samples.astype(np.float32))
    app = FakeApp(SECRET)
    app.files["tools/edit/rec.mp4"] = rec.read_bytes()
    return app, samples


def test_revoice_matches_the_level_around_it_and_returns_words(tmp_path):
    app, samples = made(tmp_path)
    data = {"edit_id": "e1", "revoice_id": "r1", "provider": "kokoro", "voice": "af_heart", "text": "Five six seven now.", "language": "en-US",
            "s": 1.4, "e": 2.4, "file_urls": {"source": "https://app.test/files/tools/edit/rec.mp4"}}
    body = run_job(req(data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    assert body["status"] == "done", body
    r = body["result"]
    assert r["check_ok"] is True and r["cost_inr"] == 0
    assert abs(r["level_diff_db"]) <= 1.0
    line = vaudio.decode(app.storage[r["audio_path"]], "wav")
    around = samples[: int(1.4 * fx.RATE)]
    assert abs(20 * np.log10(speech_rms(line) / speech_rms(np.concatenate([around, samples[int(2.4 * fx.RATE):]])))) <= 1.0
    assert r["duration"] == pytest.approx(len(line) / vaudio.RATE, abs=0.002)
    assert [w["w"] for w in r["words"]] == ["Five", "six", "seven", "now."]
    assert all(0 <= w["s"] < w["e"] <= r["duration"] + 0.001 for w in r["words"])
    assert [f["kind"] for f in body["files"]] == ["revoice_audio"]


def test_a_misheard_line_is_made_once_more_then_flagged(tmp_path):
    app, _ = made(tmp_path)
    text = "Five six seven again."
    mock.MISHEAR[text] = "something else entirely"
    try:
        data = {"edit_id": "e1", "revoice_id": "r2", "provider": "kokoro", "voice": "af_heart", "text": text, "s": 1.4, "e": 2.4,
                "file_urls": {"source": "https://app.test/files/tools/edit/rec.mp4"}}
        body = run_job(req(data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    finally:
        mock.MISHEAR.pop(text, None)
    assert body["status"] == "done", body
    assert body["result"]["check_ok"] is False
    assert body["result"]["heard"] == "something else entirely"


def test_paid_voice_reports_its_characters_and_cost(tmp_path):
    app, _ = made(tmp_path)
    text = "Five six seven, paid."
    data = {"edit_id": "e1", "revoice_id": "r3", "provider": "elevenlabs", "voice": "v1", "text": text, "s": 1.4, "e": 2.4,
            "pricing": {"inr_per_char": 0.02}, "char_budget": len(text) * 2, "file_urls": {"source": "https://app.test/files/tools/edit/rec.mp4"}}
    body = run_job(req(data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    assert body["status"] == "done", body
    assert body["result"]["cost_inr"] == pytest.approx(len(text) * 0.02)
    assert body["usage"]["chars"] == len(text)


def test_match_level_and_line_words_helpers():
    loud = fx.word(1) * 2
    quiet = np.concatenate([fx.word(2) * 0.2, fx.silence(0.3), fx.word(3) * 0.2])
    out, diff = match_level(loud.astype(np.float32), quiet.astype(np.float32))
    assert abs(diff) <= 1.0
    assert line_words("a b c", [{"s": 0, "e": 0.2}, {"s": 0.3, "e": 0.5}], 0.9) == [
        {"w": "a", "s": 0.0, "e": 0.255}, {"w": "b", "s": 0.3, "e": 0.555}, {"w": "c", "s": 0.6, "e": 0.855}]
