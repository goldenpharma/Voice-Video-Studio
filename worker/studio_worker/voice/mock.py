"""`mock` voice provider and speech check: sine beeps and a fixed transcript. No model, key or money needed.

Each made clip is remembered by its audio fingerprint, so the mock speech check "hears" exactly the text that
was sent for that clip. A swapped or repeated clip is therefore heard as the wrong words, like the real check.
"""

from __future__ import annotations

import hashlib
import threading
from typing import Callable

import numpy as np

from . import audio
from .base import Capabilities, RemoteVoice, SynthResult, VoiceProvider, VoiceSettings

_HEARD: dict[str, str] = {}
_LOCK = threading.Lock()
# Tests can make the mock check mishear a text: {sent text: heard text}.
MISHEAR: dict[str, str] = {}
# Tests can make the mock provider fail for texts containing these words.
FAIL_ON: set[str] = set()

CAPS = {
    "kokoro": Capabilities(("speed",), 1700, ("en-US",), "gpu", False),
    "chatterbox": Capabilities(("speed", "style", "stability"), 600, ("en-US",), "gpu", False),
    "elevenlabs": Capabilities(("speed", "stability", "similarity", "style"), 1700, ("en-US",), "cpu", True),
    "google_chirp": Capabilities(("speed",), 1700, ("en-US",), "cpu", True),
    "sarvam": Capabilities(("speed",), 1400, ("ta",), "cpu", True),
}


def remember(samples: np.ndarray, text: str) -> None:
    with _LOCK:
        _HEARD[audio.md5(samples)] = MISHEAR.get(text, text)


def heard(samples: np.ndarray) -> str:
    with _LOCK:
        return _HEARD.get(audio.md5(samples), "")


def beeps(text: str, speed: float = 1.0) -> np.ndarray:
    """One short beep per word; pitch comes from the text so different texts give different audio."""
    words = max(1, len(text.split()))
    seed = int(hashlib.sha1(text.encode("utf-8")).hexdigest()[:8], 16)  # noqa: S324 - pitch only
    freq = 220 + seed % 660
    word = audio.tone(0.24 / speed, freq)
    gap = np.zeros(int(audio.RATE * 0.06 / speed), dtype=np.float32)
    # A real voice breathes between sentences: a longer quiet after a word that ends one, so cuts have pauses to land on.
    breath = np.zeros(int(audio.RATE * 0.5 / speed), dtype=np.float32)
    ends = [w.endswith((".", "!", "?")) for w in text.split()] or [False]
    return np.concatenate([np.concatenate([word, breath if end and k < words - 1 else gap]) for k, end in enumerate(ends[:words])])


class MockProvider(VoiceProvider):
    name = "mock"
    price_key = None

    def __init__(self, keys: Callable[[str], str] | None = None, sample_path: str | None = None, like: str = "kokoro") -> None:
        super().__init__(keys, sample_path)
        self.like = like
        self.capabilities = CAPS.get(like, CAPS["kokoro"])
        self.calls: list[str] = []

    def list_voices(self) -> list[RemoteVoice]:
        return [RemoteVoice("mock-1", "Mock One", "Test", "American"), RemoteVoice("mock-2", "Mock Two", "Test", "British")]

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "en-US") -> SynthResult:
        from ..common.errors import JobError

        self.calls.append(text)
        if any(w in text for w in FAIL_ON):
            raise JobError("provider_5xx", "mock provider failure")
        data = audio.wav_bytes(beeps(text, settings.speed))
        remember(audio.decode(data, "wav"), text)
        return SynthResult(audio=data, fmt="wav", chars=len(text))
