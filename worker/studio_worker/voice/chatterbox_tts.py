"""Chatterbox (Resemble AI): the owner's own cloned voice from his stored 20–60 second sample. Free, GPU pool.

Sliders: Speed (done after making, without changing pitch), Style exaggeration → `exaggeration`,
Stability → `cfg_weight`. At most 600 characters per call; longer paragraphs are split by sentence.
"""

from __future__ import annotations

import threading
from typing import Any

import numpy as np

from ..common.errors import JobError
from . import audio
from .base import Capabilities, SynthResult, VoiceProvider, VoiceSettings

_MODEL: Any = None
_LOCK = threading.Lock()


def load_model() -> Any:
    global _MODEL
    with _LOCK:
        if _MODEL is None:
            try:
                import torch  # type: ignore[import-not-found]
                from chatterbox.tts import ChatterboxTTS  # type: ignore[import-not-found]
            except Exception as exc:  # noqa: BLE001
                raise JobError("model_missing", "clone voice model is not installed") from exc
            try:
                _MODEL = ChatterboxTTS.from_pretrained(device="cuda" if torch.cuda.is_available() else "cpu")
            except Exception as exc:  # noqa: BLE001
                raise JobError("model_missing", "clone voice model could not load") from exc
        return _MODEL


def exaggeration(style: float) -> float:
    """Style exaggeration 0–100 → 0.5–1.2 (0.5 is Chatterbox's own default)."""
    return round(0.5 + max(0.0, min(100.0, style)) / 100.0 * 0.7, 3)


def cfg_weight(stability: float) -> float:
    """Stability 0–100 → cfg weight 0.2–0.8 (50 → 0.5, Chatterbox's default)."""
    return round(0.2 + max(0.0, min(100.0, stability)) / 100.0 * 0.6, 3)


class ChatterboxProvider(VoiceProvider):
    name = "chatterbox"
    capabilities = Capabilities(("speed", "style", "stability"), 600, ("en-US",), "gpu", False)
    price_key = None

    def synthesize(self, text: str, voice: str, settings: VoiceSettings, language: str = "en-US") -> SynthResult:
        if not self.sample_path:
            raise JobError("bad_input", "the voice sample was not sent")
        model = load_model()
        wav = model.generate(text, audio_prompt_path=self.sample_path, exaggeration=exaggeration(settings.style), cfg_weight=cfg_weight(settings.stability))
        arr = wav.detach().cpu().numpy() if hasattr(wav, "detach") else np.asarray(wav)
        samples = audio.decode(audio.wav_bytes(arr.astype(np.float32).reshape(-1), int(getattr(model, "sr", 24_000))), "wav")
        samples = audio.change_speed(samples, settings.speed)
        return SynthResult(audio=audio.wav_bytes(samples), fmt="wav", chars=len(text))
