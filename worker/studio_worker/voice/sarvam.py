"""Sarvam Bulbul Tamil voices (model bulbul:v2, ta-IN, speakers Anushka and Karun — Assumed A4.9). CPU pool."""

from __future__ import annotations

import base64
from typing import Callable

import httpx

from ..common.errors import JobError
from . import http_util
from .base import Capabilities, RemoteVoice, SynthResult, VoiceProvider, VoiceSettings

URL = "https://api.sarvam.ai/text-to-speech"
MODEL = "bulbul:v2"
KEY = "sarvam_api_key"
SPEAKERS = ("anushka", "karun")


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
                "target_language_code": "ta-IN",
                "speaker": voice,
                "model": MODEL,
                "pace": round(max(0.7, min(1.3, settings.speed)), 3),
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
