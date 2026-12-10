"""Google Cloud Text-to-Speech Chirp 3 HD voices with a simple API key (Assumed A4.4). CPU pool.

Free up to 1,000,000 characters a month, then $30 per 1,000,000 (the app works out the cost).
"""

from __future__ import annotations

import base64
from typing import Callable

import httpx

from ..common.errors import JobError
from . import http_util
from .base import Capabilities, RemoteVoice, SynthResult, VoiceProvider, VoiceSettings

URL = "https://texttospeech.googleapis.com/v1/text:synthesize"
KEY = "google_api_key"
VOICES = ("Charon", "Kore", "Puck", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr")


class GoogleChirpProvider(VoiceProvider):
    name = "google_chirp"
    capabilities = Capabilities(("speed",), 1700, ("en-US",), "cpu", True)
    price_key = "google.chirp3"

    def __init__(self, keys: Callable[[str], str] | None = None, sample_path: str | None = None, http: httpx.Client | None = None) -> None:
        super().__init__(keys, sample_path)
        self.http = http or http_util.client()

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "en-US") -> SynthResult:
        if not voice.startswith("en-US-Chirp3-HD-"):
            raise JobError("bad_input", "unknown Chirp voice")
        res = http_util.post(
            self.http,
            URL,
            "Google",
            headers={"X-Goog-Api-Key": self.key(KEY)},
            json={
                "input": {"text": text},
                "voice": {"languageCode": "en-US", "name": voice},
                "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 24000, "speakingRate": round(settings.speed, 3)},
            },
        )
        content = (res.json() or {}).get("audioContent")
        if not content:
            raise JobError("provider_5xx", "Google sent no audio")
        return SynthResult(audio=base64.b64decode(content), fmt="wav", chars=len(text))

    def list_voices(self) -> list[RemoteVoice]:
        return [RemoteVoice(f"en-US-Chirp3-HD-{v}", v, "", "American") for v in VOICES]
