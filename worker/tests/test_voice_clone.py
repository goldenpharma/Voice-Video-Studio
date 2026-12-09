"""Chatterbox adapter (fake model) and voice.clone_check (mock voice)."""

import numpy as np
import pytest

from studio_worker.common.runner import run_job
from studio_worker.voice import audio, chatterbox_tts
from studio_worker.voice.base import VoiceSettings
from studio_worker.voice.sample_check import check_sample
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-888888888888"


def speechy(seconds: float, level: float = 0.3) -> np.ndarray:
    """Syllable-like bursts with short gaps, like someone reading."""
    burst = audio.tone(0.25, 180, level=level)
    gap = np.zeros(int(0.1 * audio.RATE), dtype=np.float32)
    unit = np.concatenate([burst, gap])
    reps = int(np.ceil(seconds * audio.RATE / len(unit)))
    return np.tile(unit, reps)[: int(seconds * audio.RATE)]


def test_a_good_30_second_sample_passes():
    r = check_sample(speechy(30))
    assert r.ok, r.problems
    assert r.seconds == 30.0 and r.clipped_percent == 0


def test_a_short_sample_says_how_long_it_is():
    r = check_sample(speechy(11))
    assert r.problems == ["Your recording is 11 seconds. It needs at least 20."]


def test_a_long_sample_says_how_long_it_is():
    assert check_sample(speechy(75)).problems == ["Your recording is 75 seconds. It needs to be 60 seconds or less."]


def test_clipped_and_quiet_samples_say_the_measured_value():
    loud = np.clip(speechy(30, level=1.6), -1, 1)
    r = check_sample(loud)
    assert any(p.startswith("Your recording is too loud:") and "% of it is clipped" in p for p in r.problems)
    quiet = check_sample(speechy(30, level=0.005))
    assert len(quiet.problems) == 1 and quiet.problems[0].startswith("Your recording is too quiet (speech level -49")


def test_two_very_different_loudness_levels_look_like_two_voices():
    s = np.concatenate([speechy(15, 0.5), speechy(15, 0.01)])
    r = check_sample(s)
    assert any("more than one voice" in p for p in r.problems), r.problems


def test_mostly_silence_is_refused():
    s = np.concatenate([speechy(6), np.zeros(int(24 * audio.RATE), dtype=np.float32)])
    r = check_sample(s)
    assert r.problems and r.problems[0].startswith("Only 14.3% of your recording has speech in it")


def test_slider_mapping():
    assert chatterbox_tts.exaggeration(0) == 0.5 and chatterbox_tts.exaggeration(100) == 1.2
    assert chatterbox_tts.cfg_weight(50) == 0.5 and chatterbox_tts.cfg_weight(0) == 0.2


def test_chatterbox_uses_the_sample_and_the_sliders(monkeypatch, tmp_path):
    calls = {}

    class FakeModel:
        sr = 24000

        def generate(self, text, audio_prompt_path, exaggeration, cfg_weight):
            calls.update(text=text, prompt=audio_prompt_path, ex=exaggeration, cfg=cfg_weight)
            return np.zeros(24000, dtype=np.float32) + 0.1

    monkeypatch.setattr(chatterbox_tts, "load_model", lambda: FakeModel())
    p = chatterbox_tts.ChatterboxProvider(sample_path=str(tmp_path / "s.wav"))
    out = p.synthesize("Hello.", "clone", VoiceSettings(speed=1.25, style=100, stability=0))
    assert calls == {"text": "Hello.", "prompt": str(tmp_path / "s.wav"), "ex": 1.2, "cfg": 0.2}
    assert audio.duration(audio.decode(out.audio, out.fmt)) == pytest.approx(0.8, abs=0.02)  # 1 s at 1.25x


def test_chatterbox_without_a_sample_is_refused():
    with pytest.raises(Exception, match="bad_input"):
        chatterbox_tts.ChatterboxProvider().synthesize("Hi", "clone", VoiceSettings())


def run_clone(tmp_path, sample: np.ndarray):
    app = FakeApp(SECRET)
    app.files["voices/v1/sample.wav"] = audio.wav_bytes(sample)
    req = {
        "job_id": JOB,
        "type": "voice.clone_check",
        "compute": "gpu",
        "input": {"voice_row_id": "v1", "file_urls": {"sample": "https://app.test/files/voices/v1/sample.wav"}},
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)


def test_clone_check_keeps_the_sample_and_makes_a_preview(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    body = run_clone(tmp_path, speechy(30))
    assert body["status"] == "done", body
    assert body["result"]["ok"] is True
    assert [f["kind"] for f in body["files"]] == ["voice_sample", "voice_preview"]
    assert body["result"]["sample_path"] and body["result"]["preview_path"]


def test_clone_check_reports_problems_without_failing_the_job(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    body = run_clone(tmp_path, speechy(11))
    assert body["status"] == "done"
    assert body["result"] == {
        "voice_row_id": "v1",
        "ok": False,
        "problems": ["Your recording is 11 seconds. It needs at least 20."],
        "measures": body["result"]["measures"],
    }
    assert body["files"] == []
