"""Checks each chunk: what the speech check heard must match what was sent (build decisions: "Decible limit lesson").

A chunk passes when at least 4 of its first 6 normalised words and at least 70% of all its words match what
was heard (Assumed A4.5). Two chunks with the same audio fingerprint (MD5) are both marked "Check this".
"""

from __future__ import annotations

import difflib
import math
import re
import threading
import unicodedata
from dataclasses import dataclass
from typing import Any, Callable, Protocol

import numpy as np

from ..align.loanwords import cross_script, spell_initials
from ..common.errors import JobError
from . import mock
from .base import mock_mode

FIRST_WORDS = 6
FIRST_NEEDED = 4
MATCH_NEEDED = 70.0
# Speech-check models (Assumed A4.10).
WHISPER_MODELS = {"en-US": "distil-large-v3", "ta": "large-v3"}

_NUMBER = re.compile(r"\d+(?:[.,]\d+)*(?:st|nd|rd|th)?")


def _say_number(token: str, lang: str) -> str:
    if lang != "en-US":
        return token
    try:
        from num2words import num2words  # type: ignore[import-not-found]
    except Exception:  # noqa: BLE001 - normalising still works without it, numbers stay as digits
        return token
    ordinal = token[-2:] in ("st", "nd", "rd", "th")
    raw = token[:-2] if ordinal else token
    raw = raw.replace(",", "")
    try:
        if ordinal:
            return num2words(int(raw), to="ordinal")
        if "." in raw:
            return num2words(float(raw))
        n = int(raw)
        if 1100 <= n <= 2099 and len(raw) == 4:
            return num2words(n, to="year")
        return num2words(n)
    except (ValueError, OverflowError, NotImplementedError):
        return token


def normalise(text: str, lang: str = "en-US") -> list[str]:
    """Lower case, numbers said as words, punctuation and hyphens dropped (Tamil: initialisms as one word)."""
    if lang != "en-US":
        text = re.sub(r"(?<![\w.])(?:[A-Z]\.?){2,4}(?![\w])", lambda m: spell_initials(m.group(0)) or m.group(0), text)
    t = text.lower().replace("-", " ").replace("—", " ").replace("–", " ")
    t = _NUMBER.sub(lambda m: f" {_say_number(m.group(0), lang)} ", t)
    t = t.replace("-", " ")
    # Keep letters, marks (Tamil vowel signs) and digits; drop punctuation and symbols.
    t = "".join(ch for ch in t if ch.isspace() or unicodedata.category(ch)[0] in "LMN")
    return t.split()


def _matches(a: list[str], b: list[str]) -> int:
    return sum(block.size for block in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks())


@dataclass
class CheckResult:
    ok: bool
    heard: str
    match_percent: float
    first_ok: bool
    note: str | None


def _first(text: str, n: int = FIRST_WORDS) -> str:
    words = text.split()
    return " ".join(words[:n]) + ("…" if len(words) > n else "")


def compare(expected: str, heard: str, lang: str = "en-US") -> CheckResult:
    exp = normalise(expected, lang)
    got = normalise(heard, lang)
    if lang != "en-US":
        # A Tamil-script loanword and the English letters the speech check wrote for it are the same word.
        exp, got = cross_script(exp, got)
    if not exp:
        return CheckResult(True, heard, 100.0, True, None)
    head = exp[:FIRST_WORDS]
    needed = FIRST_NEEDED if len(head) >= FIRST_WORDS else max(1, math.ceil(len(head) * FIRST_NEEDED / FIRST_WORDS))
    first_ok = _matches(head, got[: FIRST_WORDS + 1]) >= needed
    percent = round(100.0 * _matches(exp, got) / len(exp), 1)
    ok = first_ok and percent >= MATCH_NEEDED
    note = None
    if not heard.strip():
        note = "Nothing was heard in this paragraph."
    elif not first_ok:
        note = f"Expected to start with '{_first(expected)}' but heard '{_first(heard)}'"
    elif not ok:
        note = f"Only {percent:g}% of the words matched what was heard."
    return CheckResult(ok, heard.strip(), percent, first_ok, note)


SAME_AUDIO_NOTE = "Check this — same audio twice"


def duplicate_groups(md5s: dict[int, str]) -> list[list[int]]:
    """Chunk numbers that share an audio fingerprint (each group has 2 or more)."""
    seen: dict[str, list[int]] = {}
    for idx, h in md5s.items():
        if h:
            seen.setdefault(h, []).append(idx)
    return [sorted(g) for g in seen.values() if len(g) > 1]


class Transcriber(Protocol):
    def __call__(self, samples: np.ndarray, language: str) -> str: ...


_MODELS: dict[str, Any] = {}
_LOCK = threading.Lock()


def _whisper(language: str) -> Any:
    name = WHISPER_MODELS.get(language, WHISPER_MODELS["en-US"])
    with _LOCK:
        if name not in _MODELS:
            try:
                from faster_whisper import WhisperModel  # type: ignore[import-not-found]
            except Exception as exc:  # noqa: BLE001
                raise JobError("model_missing", "speech check model is not installed") from exc
            try:
                import torch  # type: ignore[import-not-found]

                cuda = bool(torch.cuda.is_available())
            except Exception:  # noqa: BLE001 - CPU pool has no torch
                cuda = False
            try:
                _MODELS[name] = WhisperModel(name, device="cuda" if cuda else "cpu", compute_type="float16" if cuda else "int8")
            except Exception as exc:  # noqa: BLE001
                raise JobError("model_missing", "speech check model could not load") from exc
        return _MODELS[name]


def whisper_transcribe(samples: np.ndarray, language: str) -> str:
    """faster-whisper on 16 kHz audio (our clips are 48 kHz mono: average every 3 samples)."""
    model = _whisper(language)
    n = len(samples) // 3 * 3
    pcm16k = samples[:n].reshape(-1, 3).mean(axis=1).astype(np.float32)
    segments, _info = model.transcribe(pcm16k, language="ta" if language == "ta" else "en", beam_size=1, vad_filter=False, condition_on_previous_text=False)
    return " ".join(s.text.strip() for s in segments).strip()


def mock_transcribe(samples: np.ndarray, language: str) -> str:
    return mock.heard(samples)


def get_transcriber(provider: str) -> Callable[[np.ndarray, str], str]:
    if provider == "mock" or mock_mode():
        return mock_transcribe
    return whisper_transcribe
