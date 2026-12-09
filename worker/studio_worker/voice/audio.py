"""Audio helpers: decode anything to 48 kHz mono, join with pauses, save WAV/MP3, MD5 and waveform peaks.

No loudness change here: mastering happens once on the finished film (rule 16).
"""

from __future__ import annotations

import hashlib
import io
import subprocess
import wave
from pathlib import Path

import numpy as np

from ..common.errors import JobError

RATE = 48_000


def _ffmpeg(args: list[str], data: bytes | None = None) -> bytes:
    try:
        out = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", *args], input=data, capture_output=True, timeout=600, check=False)
    except FileNotFoundError as exc:  # pragma: no cover - ffmpeg is in every worker image
        raise JobError("job_error", "ffmpeg missing") from exc
    if out.returncode != 0:
        raise JobError("bad_audio", "could not read the audio")
    return out.stdout


def decode(audio: bytes, fmt: str = "wav") -> np.ndarray:
    """Any audio bytes → float32 mono samples at 48 kHz."""
    if fmt.startswith("pcm_s16le_"):
        rate = fmt.rsplit("_", 1)[-1]
        src = ["-f", "s16le", "-ar", rate, "-ac", "1", "-i", "pipe:0"]
    else:
        src = ["-i", "pipe:0"]
    raw = _ffmpeg([*src, "-ac", "1", "-ar", str(RATE), "-f", "f32le", "pipe:1"], audio)
    return np.frombuffer(raw, dtype="<f4").astype(np.float32).copy()


def decode_file(path: str | Path) -> np.ndarray:
    return decode(Path(path).read_bytes(), Path(path).suffix.lstrip(".") or "wav")


def to_int16(samples: np.ndarray) -> np.ndarray:
    return (np.clip(samples, -1.0, 1.0) * 32767.0).round().astype("<i2")


def wav_bytes(samples: np.ndarray, rate: int = RATE) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(to_int16(samples).tobytes())
    return buf.getvalue()


def write_wav(path: str | Path, samples: np.ndarray, rate: int = RATE) -> Path:
    p = Path(path)
    p.write_bytes(wav_bytes(samples, rate))
    return p


def write_mp3(wav_path: str | Path, mp3_path: str | Path, bitrate: str = "192k") -> Path:
    _ffmpeg(["-y", "-i", str(wav_path), "-codec:a", "libmp3lame", "-b:a", bitrate, str(mp3_path)])
    return Path(mp3_path)


def duration(samples: np.ndarray, rate: int = RATE) -> float:
    return round(len(samples) / rate, 3)


def md5(samples: np.ndarray) -> str:
    """Fingerprint of the 16-bit audio (two chunks with the same value are the same audio)."""
    return hashlib.md5(to_int16(samples).tobytes()).hexdigest()  # noqa: S324 - a fingerprint, not security


def join(chunks: list[np.ndarray], pause_seconds: float, rate: int = RATE) -> tuple[np.ndarray, list[float]]:
    """Joins chunks with `pause_seconds` of silence between them. Returns the samples and each chunk's start time."""
    gap = np.zeros(int(round(max(0.0, pause_seconds) * rate)), dtype=np.float32)
    parts: list[np.ndarray] = []
    starts: list[float] = []
    pos = 0
    for i, c in enumerate(chunks):
        if i > 0:
            parts.append(gap)
            pos += len(gap)
        starts.append(round(pos / rate, 3))
        parts.append(c.astype(np.float32))
        pos += len(c)
    if not parts:
        return np.zeros(0, dtype=np.float32), []
    return np.concatenate(parts), starts


def peaks(samples: np.ndarray, buckets: int = 240) -> list[float]:
    """Waveform outline for the player: max |sample| per bucket, 0–1, two decimals."""
    if len(samples) == 0:
        return []
    n = min(buckets, len(samples))
    edges = np.linspace(0, len(samples), n + 1).astype(int)
    return [round(float(np.max(np.abs(samples[a:b]))) if b > a else 0.0, 2) for a, b in zip(edges[:-1], edges[1:])]


def tone(seconds: float, freq: float, rate: int = RATE, level: float = 0.3) -> np.ndarray:
    t = np.arange(int(round(seconds * rate)), dtype=np.float32) / rate
    return (level * np.sin(2 * np.pi * freq * t)).astype(np.float32)
