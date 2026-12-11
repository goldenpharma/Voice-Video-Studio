"""Sarvam Bulbul Tamil voices. CPU pool.

Sarvam's text-to-speech API (checked 11/12/2026 against its API reference and official SDK): models are
bulbul:v3 (the API default) and bulbul:v4-flash; bulbul:v2 is gone. The request field is `language_code`
(not `target_language_code`), pace runs 0.5-2.0 and text is at most 2,500 characters. Speakers belong to one
model: for bulbul:v3 we use Vijay and Gokul, the two voices Sarvam lists as Tamil narration voices.
"""

from __future__ import annotations

import base64
from typing import Callable

import httpx

from ..common.errors import JobError
from . import http_util
from .base import Capabilities, RemoteVoice, SynthResult, VoiceProvider, VoiceSettings

URL = "https://api.sarvam.ai/text-to-speech"
MODEL = "bulbul:v3"
LANGUAGE = "ta-IN"
KEY = "sarvam_api_key"
SPEAKERS = ("vijay", "gokul")


class SarvamProvider(VoiceProvider):
    name = "sarvam"
    capabilities = Capabilities(("speed",), 1400, ("ta",), "cpu", True)
    price_key = "sarvam.tts"

    def __init__(self, keys: Callable[[str], str] | None = None, sample_path: str | None = None, http: httpx.Client | None = None) -> None:
        super().__init__(keys, sample_path)
        self.http = http or http_util.client()

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "ta") -> SynthResult:
        if voice not in SPEAKERS:
            raise JobError("bad_input", "unknown Sarvam voice")
        res = http_util.post(
            self.http,
            URL,
            "Sarvam",
            headers={"api-subscription-key": self.key(KEY)},
            json={
                "text": text,
                "language_code": LANGUAGE,
                "speaker": voice,
                "model": MODEL,
                "pace": round(max(0.5, min(2.0, settings.speed)), 3),
                "speech_sample_rate": 22050,
                "enable_preprocessing": True,
            },
        )
        audios = (res.json() or {}).get("audios") or []
        if not audios:
            raise JobError("provider_5xx", "Sarvam sent no audio")
        return SynthResult(audio=base64.b64decode(audios[0]), fmt="wav", chars=len(text))

    def list_voices(self) -> list[RemoteVoice]:
        return [RemoteVoice(s, s.title(), "", "Tamil", "ta", "Tamil") for s in SPEAKERS]
