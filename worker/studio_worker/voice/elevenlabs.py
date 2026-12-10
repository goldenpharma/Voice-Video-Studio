"""ElevenLabs voices on the owner's existing plan (model eleven_multilingual_v2, Assumed A4.9). CPU pool."""

from __future__ import annotations

from typing import Any, Callable

import httpx

from . import http_util
from .base import Capabilities, RemoteVoice, SynthResult, VoiceProvider, VoiceSettings

BASE = "https://api.elevenlabs.io/v1"
MODEL = "eleven_multilingual_v2"
KEY = "elevenlabs_api_key"


def voice_settings(s: VoiceSettings) -> dict[str, Any]:
    """Our 0–100 sliders → ElevenLabs 0–1 values; speed 0.7–1.2 (ElevenLabs' own range)."""
    return {
        "stability": round(s.stability / 100.0, 3),
        "similarity_boost": round(s.similarity / 100.0, 3),
        "style": round(s.style / 100.0, 3),
        "use_speaker_boost": True,
        "speed": round(max(0.7, min(1.2, s.speed)), 3),
    }


def _category(labels: dict[str, Any]) -> str:
    use = str(labels.get("use_case") or labels.get("use case") or "").lower()
    for word, cat in (
        ("narrat", "Documentary"),
        ("documentary", "Documentary"),
        ("story", "Storytelling"),
        ("news", "Announcer"),
        ("announc", "Announcer"),
        ("social", "Short videos"),
        ("conversation", "Conversational"),
        ("character", "Storytelling"),
        ("commentary", "Commentary"),
    ):
        if word in use:
            return cat
    return "Conversational"


class ElevenLabsProvider(VoiceProvider):
    name = "elevenlabs"
    capabilities = Capabilities(("speed", "stability", "similarity", "style"), 1700, ("en-US",), "cpu", True)
    price_key = "elevenlabs.tts"

    def __init__(self, keys: Callable[[str], str] | None = None, sample_path: str | None = None, http: httpx.Client | None = None) -> None:
        super().__init__(keys, sample_path)
        self.http = http or http_util.client()

    def _headers(self) -> dict[str, str]:
        return {"xi-api-key": self.key(KEY), "accept": "audio/mpeg"}

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "en-US") -> SynthResult:
        res = http_util.post(
            self.http,
            f"{BASE}/text-to-speech/{voice}",
            "ElevenLabs",
            params={"output_format": "mp3_44100_128"},
            headers=self._headers(),
            json={"text": text, "model_id": MODEL, "voice_settings": voice_settings(settings)},
        )
        return SynthResult(audio=res.content, fmt="mp3", chars=len(text))

    def list_voices(self) -> list[RemoteVoice]:
        res = http_util.get(self.http, f"{BASE}/voices", "ElevenLabs", headers={"xi-api-key": self.key(KEY)})
        out: list[RemoteVoice] = []
        for v in (res.json() or {}).get("voices", []):
            labels = v.get("labels") or {}
            out.append(
                RemoteVoice(
                    voice_id=str(v.get("voice_id", ""))[:100],
                    name=str(v.get("name", "Voice"))[:80],
                    style=str(labels.get("description") or labels.get("descriptive") or v.get("category") or "")[:60],
                    accent=str(labels.get("accent") or "")[:40].title(),
                    language="en-US",
                    category=_category(labels),
                )
            )
        return [v for v in out if v.voice_id]
