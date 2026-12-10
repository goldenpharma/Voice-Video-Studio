"""voice.generate / voice.redo_chunk / voice.preview through the real runner and a fake app (mock voice, mock check)."""

import importlib.util

import pytest

from studio_worker.common.runner import run_job
from studio_worker.voice import audio, mock
from tests.fake_app import FakeApp

SECRET = "d" * 64
JOB = "11111111-2222-4333-8444-666666666666"
HAS_KOKORO = importlib.util.find_spec("kokoro") is not None


@pytest.fixture(autouse=True)
def _mock(monkeypatch):
    if not HAS_KOKORO:
        monkeypatch.setenv("VOICE_MOCK", "1")
    mock.MISHEAR.clear()
    mock.FAIL_ON.clear()
    yield
    mock.MISHEAR.clear()
    mock.FAIL_ON.clear()


def req(job_type, data):
    return {"job_id": JOB, "type": job_type, "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}


def details(app):
    return [b["detail"]["chunk"] for r, b in app.calls if r == "progress" and "detail" in b]


TWO = [
    {"idx": 0, "paragraph": 0, "text": "The first phone was heavy.", "spoken": "The first phone was heavy."},
    {"idx": 1, "paragraph": 1, "text": "Then everything changed for good.", "spoken": "Then everything changed for good."},
]


def test_generate_makes_a_two_paragraph_take(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    app = FakeApp(SECRET)
    body = run_job(req("voice.generate", {"take_id": "t1", "provider": "kokoro", "voice": "af_heart", "chunks": TWO, "pause": 0.35}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done", body
    res = body["result"]
    assert [c["status"] for c in res["chunks"]] == ["good", "good"]
    assert all(c["match_percent"] == 100.0 for c in res["chunks"])
    kinds = [f["kind"] for f in body["files"]]
    assert kinds == ["voice_chunk", "voice_chunk", "voice_wav", "voice_mp3"]
    d0, d1 = (c["duration"] for c in res["chunks"])
    assert res["duration"] == pytest.approx(d0 + d1 + 0.35, abs=0.002)
    assert len(res["peaks"]) == 240
    assert res["starts"] == [0.0, pytest.approx(d0 + 0.35, abs=0.001)]
    # Each paragraph's state is reported as it changes, in order.
    states = [(d["idx"], d["status"]) for d in details(app)]
    assert states == [(0, "making"), (0, "checking"), (0, "good"), (1, "making"), (1, "checking"), (1, "good")]
    msgs = [b["message"] for r, b in app.calls if r == "progress"]
    assert "Making voice — paragraph 2 of 2" in msgs
    assert body["usage"]["chars"] == sum(len(c["spoken"]) for c in TWO)
    assert body["usage"]["cost_inr"] == 0


@pytest.mark.skipif(not HAS_KOKORO, reason="Kokoro is not installed here; the mock test above covers the job")
def test_generate_with_real_kokoro_on_cpu(tmp_path, monkeypatch):  # pragma: no cover - needs the model
    monkeypatch.delenv("VOICE_MOCK", raising=False)
    monkeypatch.setattr("studio_worker.jobs.voice.get_transcriber", lambda _p: (lambda s, l: "The first phone was heavy. Then everything changed for good."))
    app = FakeApp(SECRET)
    body = run_job(req("voice.generate", {"provider": "kokoro", "voice": "af_heart", "chunks": TWO}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done"


def test_a_misheard_paragraph_is_redone_once_then_marked_check_this(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    mock.MISHEAR["Then everything changed for good."] = "Ten very thing strange four wood."
    app = FakeApp(SECRET)
    body = run_job(req("voice.generate", {"provider": "kokoro", "voice": "af_heart", "chunks": TWO}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    c1 = body["result"]["chunks"][1]
    assert c1["status"] == "check" and c1["attempt"] == 2
    assert c1["note"].startswith("Expected to start with 'Then everything changed for good.' but heard")
    assert [d["status"] for d in details(app) if d["idx"] == 1] == ["making", "checking", "making", "checking", "check"]
    # Still joined: "Check this" paragraphs have audio; the member accepts or redoes them.
    assert body["result"]["wav_path"]


def test_a_paid_redo_never_goes_past_the_reserved_characters(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    mock.MISHEAR["The first phone was heavy."] = "Nothing alike at all here."
    app = FakeApp(SECRET)
    data = {"provider": "kokoro", "voice": "af_heart", "chunks": TWO[:1], "char_budget": 30, "pricing": {"inr_per_char": 0.0015}}
    body = run_job(req("voice.generate", data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    c0 = body["result"]["chunks"][0]
    assert c0["status"] == "check" and c0["attempt"] == 1
    assert body["usage"]["chars"] == 26 and body["usage"]["cost_inr"] == pytest.approx(0.039)


def test_google_free_characters_are_not_charged(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    app = FakeApp(SECRET)
    data = {"provider": "google_chirp", "voice": "en-US-Chirp3-HD-Kore", "chunks": TWO, "pricing": {"inr_per_char": 0.00285, "free_chars": 30}}
    body = run_job(req("voice.generate", data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["usage"]["chars"] == 59
    assert body["usage"]["cost_inr"] == pytest.approx(29 * 0.00285, abs=1e-4)


def test_a_paragraph_the_service_fails_twice_is_marked_failed_and_the_take_is_not_joined(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    mock.FAIL_ON.add("everything")
    app = FakeApp(SECRET)
    body = run_job(req("voice.generate", {"provider": "kokoro", "voice": "af_heart", "chunks": TWO}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done"
    assert [c["status"] for c in body["result"]["chunks"]] == ["good", "failed"]
    assert "wav_path" not in body["result"]


def test_tamil_needs_a_tamil_voice(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    app = FakeApp(SECRET)
    body = run_job(req("voice.generate", {"provider": "kokoro", "voice": "af_heart", "language": "ta", "chunks": TWO}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "bad_input"


def test_redo_chunk_remakes_one_paragraph_and_joins_the_full_take_again(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    app = FakeApp(SECRET)
    other = audio.tone(1.0, 300)
    app.files["projects/p/voice_chunk/0.wav"] = audio.wav_bytes(other)
    data = {
        "provider": "kokoro",
        "voice": "af_heart",
        "pause": 0.5,
        "chunk": TWO[1],
        "total": 2,
        "others": [{"idx": 0, "name": "chunk_0"}],
        "file_urls": {"chunk_0": "https://app.test/files/projects/p/voice_chunk/0.wav"},
    }
    body = run_job(req("voice.redo_chunk", data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done", body
    res = body["result"]
    assert res["chunks"][0]["idx"] == 1 and res["chunks"][0]["status"] == "good"
    assert [f["kind"] for f in body["files"]] == ["voice_chunk", "voice_wav", "voice_mp3"]
    assert res["duration"] == pytest.approx(1.0 + 0.5 + res["chunks"][0]["duration"], abs=0.002)


def test_redo_finds_the_same_audio_twice(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    app = FakeApp(SECRET)
    same = mock.beeps(TWO[1]["spoken"])
    same = audio.decode(audio.wav_bytes(same), "wav")
    app.files["projects/p/voice_chunk/0.wav"] = audio.wav_bytes(same)
    data = {"provider": "kokoro", "voice": "af_heart", "chunk": TWO[1], "total": 2, "others": [{"idx": 0, "name": "chunk_0"}], "file_urls": {"chunk_0": "https://app.test/files/projects/p/voice_chunk/0.wav"}}
    body = run_job(req("voice.redo_chunk", data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    res = body["result"]
    assert res["chunks"][0]["status"] == "check" and res["chunks"][0]["note"] == "Check this — same audio twice"
    assert res["flags"] == [{"idx": 0, "note": "Check this — same audio twice"}]


def test_preview_is_at_most_eight_seconds(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    app = FakeApp(SECRET)
    text = " ".join(["word"] * 60)
    body = run_job(req("voice.preview", {"voice_row_id": "v1", "provider": "kokoro", "voice": "af_heart", "text": text}), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done"
    assert body["result"]["duration"] == pytest.approx(8.0, abs=0.01)
    assert body["files"][0]["kind"] == "voice_preview" and body["files"][0]["content_type"] == "audio/mpeg"
