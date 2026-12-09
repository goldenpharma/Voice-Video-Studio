"""Kokoro-82M stock US English voices (free, GPU pool; also runs slowly on CPU)."""

from __future__ import annotations

import threading
from typing import Any

import numpy as np

from ..common.errors import JobError
from . import audio
from .base import Capabilities, SynthResult, VoiceProvider, VoiceSettings

VOICES = ("af_heart", "af_bella", "af_nicole", "af_sarah", "am_michael", "am_adam", "am_fenrir", "am_puck")
KOKORO_RATE = 24_000

_PIPELINE: Any = None
_LOCK = threading.Lock()


def load_pipeline() -> Any:
    """Loads once per container. Weights come from the models volume (HF_HOME) after the first download."""
    global _PIPELINE
    with _LOCK:
        if _PIPELINE is None:
            try:
                from kokoro import KPipeline  # type: ignore[import-not-found]
            except Exception as exc:  # noqa: BLE001
                raise JobError("model_missing", "voice model is not installed") from exc
            try:
                _PIPELINE = KPipeline(lang_code="a")  # American English
            except Exception as exc:  # noqa: BLE001 - download or load failure
                raise JobError("model_missing", "voice model could not load") from exc
        return _PIPELINE


class KokoroProvider(VoiceProvider):
    name = "kokoro"
    capabilities = Capabilities(("speed",), 1700, ("en-US",), "gpu", False)
    price_key = None

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "en-US") -> SynthResult:
        if voice not in VOICES:
            raise JobError("bad_input", "unknown Kokoro voice")
        pipeline = load_pipeline()
        parts: list[np.ndarray] = []
        for item in pipeline(text, voice=voice, speed=settings.speed, split_pattern=None):
            wav = item[2] if isinstance(item, tuple) else getattr(item, "audio", None)
            if wav is None:
                continue
            arr = wav.detach().cpu().numpy() if hasattr(wav, "detach") else np.asarray(wav)
            parts.append(arr.astype(np.float32).reshape(-1))
        if not parts:
            raise JobError("bad_audio", "the voice model made no audio")
        return SynthResult(audio=audio.wav_bytes(np.concatenate(parts), KOKORO_RATE), fmt="wav", chars=len(text))
