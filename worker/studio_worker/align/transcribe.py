"""Word timings from faster-whisper (word timestamps, VAD on), plus a mock for tests and builder machines.

Each word is {w, s, e, p}: the word as written, start and end in seconds, and the model's probability.
"""

from __future__ import annotations

from typing import Any, Callable

import numpy as np

from ..common.errors import JobError
from ..voice import audio
from ..voice.base import mock_mode
from ..voice.verify import WHISPER_MODELS, _whisper

Word = dict[str, Any]
Progress = Callable[[float], None]

# Tests set the words the mock "hears", in order; extra detected words are heard as "uh".
MOCK_WORDS: list[str] = []


def to_16k(samples: np.ndarray) -> np.ndarray:
    """48 kHz mono → 16 kHz mono for the speech model (average of every 3 samples)."""
    n = len(samples) // 3 * 3
    return samples[:n].reshape(-1, 3).mean(axis=1).astype(np.float32)


def model_name(language: str) -> str:
    return WHISPER_MODELS.get(language, WHISPER_MODELS["en-US"])


def whisper_words(samples: np.ndarray, language: str, progress: Progress | None = None, initial_prompt: str | None = None) -> list[Word]:
    model = _whisper(language)
    pcm = to_16k(samples)
    total = max(0.001, len(pcm) / 16_000)
    segments, _info = model.transcribe(
        pcm,
        language="ta" if language == "ta" else "en",
        word_timestamps=True,
        vad_filter=True,
        beam_size=5,
        condition_on_previous_text=False,
        **({"initial_prompt": initial_prompt} if initial_prompt else {}),
    )
    words: list[Word] = []
    for seg in segments:
        for w in seg.words or []:
            text = str(w.word).strip()
            if text:
                words.append({"w": text, "s": round(float(w.start), 3), "e": round(float(w.end), 3), "p": round(float(w.probability), 3)})
        if progress:
            progress(min(1.0, float(seg.end) / total))
    return words


def mock_words(samples: np.ndarray, language: str, progress: Progress | None = None, hint: list[str] | None = None) -> list[Word]:
    """Each burst of sound is one word (the mock voice makes one beep per word). Bursts are labelled from `hint`
    (the self-test sends the script's words in pretend mode), else from MOCK_WORDS (tests), else "uh"."""
    db = audio.frame_db(samples, 0.01)
    voiced = db > -35.0
    words: list[Word] = []
    start: int | None = None
    quiet = 0
    for i, v in enumerate(list(voiced) + [False] * 5):
        if v:
            if start is None:
                start = i
            quiet = 0
        elif start is not None:
            quiet += 1
            if quiet >= 4:  # 40 ms of quiet ends a word
                end = i - quiet + 1
                words.append({"s": round(start * 0.01, 3), "e": round(end * 0.01, 3), "p": 0.99})
                start = None
                quiet = 0
    labels = hint if hint else MOCK_WORDS
    for k, w in enumerate(words):
        w["w"] = labels[k] if k < len(labels) else "uh"
    if progress:
        progress(1.0)
    return [{"w": w["w"], "s": w["s"], "e": w["e"], "p": w["p"]} for w in words]


def transcribe(
    samples: np.ndarray, language: str, progress: Progress | None = None, initial_prompt: str | None = None, hint: list[str] | None = None
) -> tuple[list[Word], str]:
    """Returns the words and the model name used. `initial_prompt` steers the model (Phase 13: keep "um"/"uh").
    `hint` labels the mock's words only (self-test pretend mode); the real model never sees it."""
    if mock_mode():
        return mock_words(samples, language, progress, hint), "mock"
    try:
        return whisper_words(samples, language, progress, initial_prompt), model_name(language)
    except JobError:
        raise
    except Exception as exc:  # noqa: BLE001 - a model crash is reported as the model failing, never its text
        raise JobError("model_missing", "speech model failed") from exc
