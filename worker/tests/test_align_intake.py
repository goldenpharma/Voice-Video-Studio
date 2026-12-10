"""voice.intake through the real runner and a fake app (mock transcriber, synthetic voiceovers)."""

import pytest

from studio_worker.align import transcribe as tr
from studio_worker.common.runner import run_job
from tests import audio_fixtures as fx
from tests.fake_app import FakeApp

SECRET = "e" * 64
JOB = "11111111-2222-4333-8444-777777777777"
SENTENCES = [
    "The first phone was heavy.",
    "It weighed more than a brick.",
    "Then everything changed for good.",
    "Phones became small and cheap.",
    "Everyone wanted one.",
    "Networks grew every single year.",
    "Some companies did not survive.",
    "This is their story.",
]


@pytest.fixture(autouse=True)
def _mock(monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    tr.MOCK_WORDS.clear()
    yield
    tr.MOCK_WORDS.clear()


def run(tmp_path, samples, words, min_seconds=0):
    tr.MOCK_WORDS[:] = words
    app = FakeApp(SECRET)
    app.files["projects/p/voiceover/vo.wav"] = fx.wav(samples)
    req = {
        "job_id": JOB,
        "type": "voice.intake",
        "compute": "cpu",
        "input": {"voiceover_id": "v1", "language": "en-US", "min_seconds": min_seconds, "file_urls": {"audio": "https://app.test/files/projects/p/voiceover/vo.wav"}},
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    return body, app


def test_clean_file_passes(tmp_path):
    samples, words, _ = fx.speech(SENTENCES)
    body, app = run(tmp_path, samples, words, min_seconds=10)
    assert body["status"] == "done", body
    r = body["result"]
    assert r["duration"] == pytest.approx(len(samples) / fx.RATE, abs=0.01)
    assert r["long_silences"] == []
    assert r["clip_points"] == []
    assert r["too_short"] is False
    assert len(r["words"]) == len(words)
    assert [w["w"] for w in r["words"]] == words
    # One pause between each pair of sentences (plus lead and tail silence).
    inner = [p for p in r["pauses"] if 0.1 < p[0] < r["duration"] - 0.6]
    assert len(inner) == len(SENTENCES) - 1
    assert r["lufs"] is not None and -40 < r["lufs"] < 0
    assert r["true_peak_db"] is not None and r["true_peak_db"] < 0
    assert [f["kind"] for f in body["files"]] == ["voiceover_wav", "voice_peaks"]
    assert len(r["peaks"]) == 400
    msgs = [b["message"] for route, b in app.calls if route == "progress"]
    assert any(m.startswith("Listening to the voiceover — ") and m.endswith("%") for m in msgs)


def test_three_second_gap_is_flagged_with_its_length_and_time(tmp_path):
    samples, words, starts = fx.speech(SENTENCES, gaps={4: 3.0})
    body, _ = run(tmp_path, samples, words)
    longs = body["result"]["long_silences"]
    assert len(longs) == 1
    gap = longs[0]
    assert gap["where"] == "inside"
    assert gap["seconds"] == pytest.approx(3.06, abs=0.1)
    assert gap["end"] == pytest.approx(starts[4], abs=0.05)


def test_long_silence_at_the_start_counts_over_one_second(tmp_path):
    samples, words, _ = fx.speech(SENTENCES, lead=1.5)
    body, _ = run(tmp_path, samples, words)
    longs = body["result"]["long_silences"]
    assert [x["where"] for x in longs] == ["start"]
    assert longs[0]["seconds"] == pytest.approx(1.5, abs=0.1)


def test_clipped_file_is_flagged_at_the_right_second(tmp_path):
    samples, words, _ = fx.speech(SENTENCES)
    loud = fx.clip_burst(samples, at=6.2, seconds=0.5)
    body, _ = run(tmp_path, loud, words)
    clips = body["result"]["clip_points"]
    assert len(clips) == 1
    assert clips[0]["at"] == pytest.approx(6.2, abs=0.05)
    assert clips[0]["runs"] > 5


def test_a_few_full_scale_samples_are_not_clipping(tmp_path):
    samples, words, _ = fx.speech(SENTENCES)
    samples[fx.RATE * 3 : fx.RATE * 3 + 3] = 1.0  # one run in one second
    body, _ = run(tmp_path, samples, words)
    assert body["result"]["clip_points"] == []


def test_too_short_file_is_flagged(tmp_path):
    samples, words, _ = fx.speech(SENTENCES[:3])
    body, _ = run(tmp_path, samples, words, min_seconds=480)
    r = body["result"]
    assert r["too_short"] is True
    assert r["duration"] < 480


def test_silent_file_fails_with_no_speech(tmp_path):
    body, _ = run(tmp_path, fx.silence(5.0), [])
    assert body["status"] == "failed"
    assert body["error_code"] == "no_speech"


def test_unreadable_file_fails_with_audio_unreadable(tmp_path):
    app = FakeApp(SECRET)
    app.files["projects/p/voiceover/vo.mp3"] = b"this is not audio at all"
    req = {
        "job_id": JOB,
        "type": "voice.intake",
        "compute": "cpu",
        "input": {"voiceover_id": "v1", "file_urls": {"audio": "https://app.test/files/projects/p/voiceover/vo.mp3"}},
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "failed"
    assert body["error_code"] == "audio_unreadable"
