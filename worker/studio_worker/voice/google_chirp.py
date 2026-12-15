"""Google Cloud Text-to-Speech Chirp 3 HD voices with a simple API key (Assumed A4.4). CPU pool.

English (en-US) and, since 15/12/2026, Tamil (ta-IN): the same voice names exist in both languages.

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
TAMIL_VOICES = ("Charon", "Orus", "Kore", "Aoede")
# The studio's language → Google's language code and voice-name prefix.
LOCALES = {"en-US": "en-US", "ta": "ta-IN"}


class GoogleChirpProvider(VoiceProvider):
    name = "google_chirp"
    capabilities = Capabilities(("speed",), 1700, ("en-US", "ta"), "cpu", True)
    price_key = "google.chirp3"

    def __init__(self, keys: Callable[[str], str] | None = None, sample_path: str | None = None, http: httpx.Client | None = None) -> None:
        super().__init__(keys, sample_path)
        self.http = http or http_util.client()

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "en-US") -> SynthResult:
        locale = LOCALES.get(language)
        if not locale or not voice.startswith(f"{locale}-Chirp3-HD-"):
            raise JobError("bad_input", "unknown Chirp voice for this language")
        res = http_util.post(
            self.http,
            URL,
            "Google",
            headers={"X-Goog-Api-Key": self.key(KEY)},
            json={
                "input": {"text": text},
                "voice": {"languageCode": locale, "name": voice},
                "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 24000, "speakingRate": round(settings.speed, 3)},
            },
        )
        content = (res.json() or {}).get("audioContent")
        if not content:
            raise JobError("provider_5xx", "Google sent no audio")
        return SynthResult(audio=base64.b64decode(content), fmt="wav", chars=len(text))

    def list_voices(self) -> list[RemoteVoice]:
        english = [RemoteVoice(f"en-US-Chirp3-HD-{v}", v, "", "American") for v in VOICES]
        return english + [RemoteVoice(f"ta-IN-Chirp3-HD-{v}", v, "", "Tamil", "ta", "Tamil") for v in TAMIL_VOICES]
