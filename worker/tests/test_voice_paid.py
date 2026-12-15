"""ElevenLabs, Google Chirp and Sarvam adapters against recorded answers (no live calls, no keys, no money)."""

import json
from pathlib import Path

import httpx
import pytest

from studio_worker.common.errors import JobError
from studio_worker.common.protocol import derive_keys, seal
from studio_worker.common.runner import run_job
from studio_worker.voice import audio, http_util
from studio_worker.voice.base import VoiceSettings
from studio_worker.voice.elevenlabs import ElevenLabsProvider, voice_settings
from studio_worker.voice.google_chirp import GoogleChirpProvider
from studio_worker.voice.sarvam import SarvamProvider
from tests.fake_app import FakeApp

FIX = Path(__file__).parent / "fixtures" / "voice"
FAKE_KEYS = {"elevenlabs_api_key": "el-test-not-real-0001", "google_api_key": "g-test-not-real-0002", "sarvam_api_key": "sv-test-not-real-0003"}
SECRET = "1" * 64
JOB = "11111111-2222-4333-8444-999999999999"


class Recorder:
    def __init__(self, status=200, body=None, content=None):
        self.requests: list[httpx.Request] = []
        self.status, self.body, self.content = status, body, content

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.content is not None:
            return httpx.Response(self.status, content=self.content)
        return httpx.Response(self.status, json=self.body)

    def client(self):
        return httpx.Client(transport=httpx.MockTransport(self))


def keys(name):
    return FAKE_KEYS[name]


def test_elevenlabs_sends_the_model_sliders_and_key_header():
    rec = Recorder(content=(FIX / "elevenlabs_tts.mp3").read_bytes())
    p = ElevenLabsProvider(keys, http=rec.client())
    out = p.synthesize("Hello there.", "JBFqnCBsd6RMkjVDRZzb", VoiceSettings(speed=1.3, stability=40, similarity=80, style=10))
    req = rec.requests[0]
    assert str(req.url) == "https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?output_format=mp3_44100_128"
    assert req.headers["xi-api-key"] == FAKE_KEYS["elevenlabs_api_key"]
    body = json.loads(req.content)
    assert body == {
        "text": "Hello there.",
        "model_id": "eleven_multilingual_v2",
        "voice_settings": {"stability": 0.4, "similarity_boost": 0.8, "style": 0.1, "use_speaker_boost": True, "speed": 1.2},
    }
    assert out.fmt == "mp3" and out.chars == 12
    assert audio.duration(audio.decode(out.audio, out.fmt)) == pytest.approx(0.5, abs=0.08)


def test_elevenlabs_lists_the_account_voices():
    rec = Recorder(body=json.loads((FIX / "elevenlabs_voices.json").read_text()))
    voices = ElevenLabsProvider(keys, http=rec.client()).list_voices()
    assert [(v.voice_id, v.name, v.accent, v.category) for v in voices] == [
        ("JBFqnCBsd6RMkjVDRZzb", "George", "British", "Documentary"),
        ("EXAVITQu4vr4xnSDxMaL", "Sarah", "American", "Announcer"),
        ("cloned123", "My Clone", "", "Conversational"),
    ]
    assert str(rec.requests[0].url) == "https://api.elevenlabs.io/v1/voices"


def test_google_chirp_request_and_audio():
    rec = Recorder(body=json.loads((FIX / "google_synthesize.json").read_text()))
    out = GoogleChirpProvider(keys, http=rec.client()).synthesize("Hello.", "en-US-Chirp3-HD-Kore", VoiceSettings(speed=0.9))
    req = rec.requests[0]
    assert str(req.url) == "https://texttospeech.googleapis.com/v1/text:synthesize"
    assert req.headers["x-goog-api-key"] == FAKE_KEYS["google_api_key"]
    assert "key=" not in str(req.url)  # the key never sits in the address (addresses end up in logs)
    assert json.loads(req.content) == {
        "input": {"text": "Hello."},
        "voice": {"languageCode": "en-US", "name": "en-US-Chirp3-HD-Kore"},
        "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 24000, "speakingRate": 0.9},
    }
    assert audio.duration(audio.decode(out.audio, out.fmt)) == pytest.approx(0.5, abs=0.01)


def test_google_chirp_speaks_tamil_with_tamil_voices():
    rec = Recorder(body=json.loads((FIX / "google_synthesize.json").read_text()))
    GoogleChirpProvider(keys, http=rec.client()).synthesize("வணக்கம்.", "ta-IN-Chirp3-HD-Charon", VoiceSettings(), "ta")
    assert json.loads(rec.requests[0].content)["voice"] == {"languageCode": "ta-IN", "name": "ta-IN-Chirp3-HD-Charon"}
    assert "ta" in GoogleChirpProvider.capabilities.languages
    tamil = [v for v in GoogleChirpProvider(keys, http=rec.client()).list_voices() if v.language == "ta"]
    assert [v.voice_id for v in tamil] == ["ta-IN-Chirp3-HD-Charon", "ta-IN-Chirp3-HD-Orus", "ta-IN-Chirp3-HD-Kore", "ta-IN-Chirp3-HD-Aoede"]


def test_google_chirp_never_mixes_a_voice_and_a_language():
    rec = Recorder(body={})
    with pytest.raises(JobError):
        GoogleChirpProvider(keys, http=rec.client()).synthesize("x", "en-US-Chirp3-HD-Kore", VoiceSettings(), "ta")
    with pytest.raises(JobError):
        GoogleChirpProvider(keys, http=rec.client()).synthesize("x", "ta-IN-Chirp3-HD-Kore", VoiceSettings(), "en-US")
    assert rec.requests == []


def test_sarvam_request_and_audio():
    rec = Recorder(body=json.loads((FIX / "sarvam_tts.json").read_text()))
    out = SarvamProvider(keys, http=rec.client()).synthesize("வணக்கம்.", "gokul", VoiceSettings(speed=1.1), "ta")
    req = rec.requests[0]
    assert str(req.url) == "https://api.sarvam.ai/text-to-speech"
    assert req.headers["api-subscription-key"] == FAKE_KEYS["sarvam_api_key"]
    assert json.loads(req.content) == {
        "text": "வணக்கம்.",
        "language_code": "ta-IN",
        "speaker": "gokul",
        "model": "bulbul:v3",
        "pace": 1.1,
        "speech_sample_rate": 22050,
        "enable_preprocessing": True,
    }
    assert audio.duration(audio.decode(out.audio, out.fmt)) == pytest.approx(0.5, abs=0.01)


def test_sarvam_pace_stays_in_the_api_range_and_old_voices_are_refused():
    rec = Recorder(body=json.loads((FIX / "sarvam_tts.json").read_text()))
    SarvamProvider(keys, http=rec.client()).synthesize("x", "vijay", VoiceSettings(speed=3.0), "ta")
    assert json.loads(rec.requests[0].content)["pace"] == 2.0
    with pytest.raises(JobError):
        SarvamProvider(keys, http=rec.client()).synthesize("x", "anushka", VoiceSettings(), "ta")


@pytest.mark.parametrize(
    "status,body,code",
    [
        (401, {"detail": "invalid api key"}, "bad_key"),
        (403, {}, "bad_key"),
        (402, {}, "provider_quota"),
        (400, {"detail": {"status": "quota_exceeded"}}, "provider_quota"),
        (429, {"detail": "too many requests"}, "provider_5xx"),
        (503, {}, "provider_5xx"),
        (422, {"detail": "bad text"}, "bad_input"),
    ],
)
def test_service_answers_become_plain_codes(status, body, code):
    rec = Recorder(status=status, body=body)
    with pytest.raises(JobError) as e:
        SarvamProvider(keys, http=rec.client()).synthesize("x", "vijay", VoiceSettings(), "ta")
    assert e.value.code == code
    assert FAKE_KEYS["sarvam_api_key"] not in e.value.detail


def test_unknown_voices_are_refused_before_any_call():
    rec = Recorder(body={})
    with pytest.raises(JobError):
        GoogleChirpProvider(keys, http=rec.client()).synthesize("x", "en-GB-Wavenet-A", VoiceSettings())
    with pytest.raises(JobError):
        SarvamProvider(keys, http=rec.client()).synthesize("x", "meera", VoiceSettings(), "ta")
    assert rec.requests == []


def test_settings_map_to_elevenlabs_ranges():
    assert voice_settings(VoiceSettings(speed=0.7, stability=0, similarity=100, style=100))["speed"] == 0.7


def _run(job_type, data, monkeypatch, rec, tmp_path, keys_for_job):
    monkeypatch.setattr(http_util, "client", rec.client)
    app = FakeApp(SECRET)
    sealed = seal(derive_keys(SECRET).seal, JOB, keys_for_job)
    req = {"job_id": JOB, "type": job_type, "compute": "cpu", "input": data, "sealed_keys": sealed, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)


def test_list_remote_job_returns_the_voices(monkeypatch, tmp_path):
    rec = Recorder(body=json.loads((FIX / "elevenlabs_voices.json").read_text()))
    body = _run("voice.list_remote", {"provider": "elevenlabs"}, monkeypatch, rec, tmp_path, {"elevenlabs_api_key": FAKE_KEYS["elevenlabs_api_key"]})
    assert body["status"] == "done"
    assert [v["name"] for v in body["result"]["voices"]] == ["George", "Sarah", "My Clone"]
    assert FAKE_KEYS["elevenlabs_api_key"] not in json.dumps(body)


def test_list_remote_without_the_key_fails_plainly(monkeypatch, tmp_path):
    rec = Recorder(body={})
    body = _run("voice.list_remote", {"provider": "elevenlabs"}, monkeypatch, rec, tmp_path, {})
    assert body["status"] == "failed" and body["error_code"] == "missing_key"


def test_key_test_for_sarvam_makes_one_word_and_counts_it(monkeypatch, tmp_path):
    rec = Recorder(body=json.loads((FIX / "sarvam_tts.json").read_text()))
    data = {"provider": "sarvam", "pricing": {"inr_per_char": 0.0015}}
    body = _run("voice.key_test", data, monkeypatch, rec, tmp_path, {"sarvam_api_key": FAKE_KEYS["sarvam_api_key"]})
    assert body["status"] == "done" and body["result"]["ok"] is True
    assert body["result"]["line"] == "Key works. Made one word (0.5 seconds)."
    assert body["usage"]["chars"] == len("வணக்கம்.") and body["usage"]["cost_inr"] < 1


def test_key_test_with_a_refused_key(monkeypatch, tmp_path):
    rec = Recorder(status=401, body={"error": "bad key"})
    body = _run("voice.key_test", {"provider": "google_chirp"}, monkeypatch, rec, tmp_path, {"google_api_key": FAKE_KEYS["google_api_key"]})
    assert body["status"] == "failed" and body["error_code"] == "bad_key"


def test_generate_with_a_paid_voice_stops_at_once_on_a_refused_key(monkeypatch, tmp_path):
    rec = Recorder(status=401, body={})
    chunks = [{"idx": 0, "paragraph": 0, "text": "One.", "spoken": "One."}, {"idx": 1, "paragraph": 1, "text": "Two.", "spoken": "Two."}]
    body = _run("voice.generate", {"provider": "elevenlabs", "voice": "x", "chunks": chunks}, monkeypatch, rec, tmp_path, {"elevenlabs_api_key": FAKE_KEYS["elevenlabs_api_key"]})
    assert body["status"] == "failed" and body["error_code"] == "bad_key"
    assert len(rec.requests) == 1
