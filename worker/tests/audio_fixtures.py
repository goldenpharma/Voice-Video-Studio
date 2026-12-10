"""Synthetic voiceovers for the Phase 5 tests: one beep per word, pauses between sentences.

The mock transcriber hears one word per beep, so a test can say exactly which words were "spoken" and where.
No speech model is needed (the build machine cannot download one).
"""

from __future__ import annotations

import numpy as np

from studio_worker.voice import audio

RATE = audio.RATE
WORD = 0.24
GAP = 0.06


def silence(seconds: float) -> np.ndarray:
    return np.zeros(int(round(seconds * RATE)), dtype=np.float32)


def word(i: int) -> np.ndarray:
    return audio.tone(WORD, 300 + (i * 37) % 500, level=0.3)


def speech(sentences: list[str], pause: float = 0.6, lead: float = 0.2, tail: float = 0.5, gaps: dict[int, float] | None = None) -> tuple[np.ndarray, list[str], list[float]]:
    """Builds the audio. Returns samples, the spoken words in order, and each sentence's first-word start time.

    `gaps` = {sentence index: pause in seconds before that sentence} overrides `pause`.
    """
    parts = [silence(lead)]
    pos = lead
    words: list[str] = []
    starts: list[float] = []
    k = 0
    for si, sentence in enumerate(sentences):
        if si > 0:
            p = (gaps or {}).get(si, pause)
            parts.append(silence(p))
            pos += p
        starts.append(round(pos, 3))
        for w in sentence.split():
            parts.append(word(k))
            parts.append(silence(GAP))
            pos += WORD + GAP
            words.append(w)
            k += 1
    parts.append(silence(tail))
    return np.concatenate(parts), words, starts


def clip_burst(samples: np.ndarray, at: float, seconds: float = 0.5) -> np.ndarray:
    """Overwrites part of the audio with a loud tone that hits full scale on every crest."""
    out = samples.copy()
    a = int(at * RATE)
    n = int(seconds * RATE)
    t = np.arange(n, dtype=np.float32) / RATE
    out[a : a + n] = np.clip(1.6 * np.sin(2 * np.pi * 220 * t), -1.0, 1.0)
    return out


def wav(samples: np.ndarray) -> bytes:
    return audio.wav_bytes(samples)
