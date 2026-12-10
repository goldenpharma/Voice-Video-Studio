"""The provider interface every voice adapter follows (docs/plans/phase-4-voice-studio.md, "Providers")."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Any, Callable

from ..common.errors import JobError

# The five real providers plus `mock` (tests and builder machines without models).
PROVIDERS = ("kokoro", "chatterbox", "elevenlabs", "google_chirp", "sarvam")


@dataclass(frozen=True)
class Capabilities:
    """What a provider can do. `sliders` names the settings it reads: speed, stability, similarity, style."""

    sliders: tuple[str, ...]
    max_chars: int
    languages: tuple[str, ...]
    compute: str  # "cpu" or "gpu"
    paid: bool


@dataclass
class VoiceSettings:
    speed: float = 1.0  # 0.7–1.3
    stability: float = 50.0  # 0–100
    similarity: float = 75.0  # 0–100
    style: float = 0.0  # 0–100 (style exaggeration)

    @classmethod
    def from_input(cls, data: dict[str, Any] | None) -> "VoiceSettings":
        d = data or {}

        def num(key: str, default: float, lo: float, hi: float) -> float:
            try:
                v = float(d.get(key, default))
            except (TypeError, ValueError):
                v = default
            return max(lo, min(hi, v))

        return cls(
            speed=num("speed", 1.0, 0.7, 1.3),
            stability=num("stability", 50.0, 0.0, 100.0),
            similarity=num("similarity", 75.0, 0.0, 100.0),
            style=num("style", 0.0, 0.0, 100.0),
        )


@dataclass
class SynthResult:
    """Audio from one call. `fmt` tells the decoder what the bytes are: wav, mp3, or pcm_s16le_<rate>."""

    audio: bytes
    fmt: str
    chars: int
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class RemoteVoice:
    voice_id: str
    name: str
    style: str = ""
    accent: str = ""
    language: str = "en-US"
    category: str = "Documentary"


class VoiceProvider:
    """Base class. Adapters set `name`, `capabilities`, `price_key` and implement `synthesize`."""

    name: str = ""
    capabilities: Capabilities
    price_key: str | None = None

    def __init__(self, keys: Callable[[str], str] | None = None, sample_path: str | None = None) -> None:
        self._keys = keys
        self.sample_path = sample_path

    def key(self, name: str) -> str:
        if self._keys is None:
            raise JobError("missing_key", f"{name} was not sent with this job")
        return self._keys(name)

    def list_voices(self) -> list[RemoteVoice]:
        return []

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "en-US") -> SynthResult:
        raise NotImplementedError


def mock_mode() -> bool:
    """VOICE_MOCK=1 swaps every provider and the speech check for the mock (tests, builder machines); so does a
    Self-test job sent in pretend mode (Phase 17)."""
    from ..common import pretend

    return os.environ.get("VOICE_MOCK") == "1" or pretend.on()


def get_provider(name: str, keys: Callable[[str], str] | None = None, sample_path: str | None = None) -> VoiceProvider:
    from . import mock

    if name == "mock" or mock_mode():
        return mock.MockProvider(keys, sample_path, like=name if name in PROVIDERS else "kokoro")
    if name == "kokoro":
        from .kokoro_tts import KokoroProvider

        return KokoroProvider(keys, sample_path)
    if name == "chatterbox":
        from .chatterbox_tts import ChatterboxProvider

        return ChatterboxProvider(keys, sample_path)
    if name == "elevenlabs":
        from .elevenlabs import ElevenLabsProvider

        return ElevenLabsProvider(keys, sample_path)
    if name == "google_chirp":
        from .google_chirp import GoogleChirpProvider

        return GoogleChirpProvider(keys, sample_path)
    if name == "sarvam":
        from .sarvam import SarvamProvider

        return SarvamProvider(keys, sample_path)
    raise JobError("bad_input", "unknown voice provider")
