"""Voiceover intake measures: loudness and true peak (ebur128), clipping, pauses and long silences (silencedetect).

Numbers follow the phase 5 plan:
- pauses: silencedetect=noise=-38dB:d=0.4; when there is less than one pause per 12 s on average, again with d=0.32;
  fix 22 adds the voiceover's own quiet stretches of 0.15 s or more, measured against its own noise floor
  (`quiet_runs`), so the short gaps between sentences in Sarvam and Kokoro voices are found too;
- long silence: 2.0 s or more inside the audio, or more than 1.0 s at the very start (Assumed A5.1);
- clipping: runs of 3+ samples at full scale; a second is flagged when it holds more than 5 runs (Assumed A5.2).
"""

from __future__ import annotations

import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from ..common.errors import JobError

SILENCE_NOISE = "-38dB"
SILENCE_D = 0.4
SILENCE_D_SPARSE = 0.32
PAUSE_EVERY_SECONDS = 12.0
LONG_INSIDE = 2.0
LONG_AT_START = 1.0
FULL_SCALE = 0.999
CLIP_RUN = 3
CLIP_RUNS_PER_SECOND = 5
QUIET_FRAME = 0.01  # 10 ms frames for the adaptive pause finder
QUIET_MIN = 0.15  # shortest quiet stretch that counts as a pause
QUIET_ABOVE_FLOOR = 10.0  # dB above the voiceover's own noise floor
QUIET_BELOW_SPEECH = 20.0  # never closer than this to the speech level
QUIET_DEEPEST = 40.0  # never asks for more than this below the speech level


def _ffmpeg_stderr(args: list[str]) -> str:
    try:
        out = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *args], capture_output=True, timeout=900, check=False)
    except FileNotFoundError as exc:  # pragma: no cover - ffmpeg is in every worker image
        raise JobError("job_error", "ffmpeg missing") from exc
    if out.returncode != 0:
        raise JobError("audio_unreadable", "ffmpeg could not read the audio")
    return out.stderr.decode("utf-8", "replace")


@dataclass
class Loudness:
    lufs: float | None
    true_peak_db: float | None


def loudness(path: str | Path) -> Loudness:
    """Integrated loudness (LUFS) and true peak (dBTP) from ebur128's summary."""
    err = _ffmpeg_stderr(["-i", str(path), "-filter_complex", "ebur128=peak=true", "-f", "null", "-"])
    summary = err[err.rfind("Summary:") :] if "Summary:" in err else err
    i = re.search(r"I:\s*(-?[\d.]+|-inf)\s*LUFS", summary)
    p = re.search(r"True peak:\s*Peak:\s*(-?[\d.]+|-inf)\s*dBFS", summary, re.S)
    def num(m: re.Match[str] | None) -> float | None:
        if not m or m.group(1) == "-inf":
            return None
        return round(float(m.group(1)), 1)
    return Loudness(num(i), num(p))


def silences(path: str | Path, duration: float, d: float = SILENCE_D) -> list[tuple[float, float]]:
    err = _ffmpeg_stderr(["-i", str(path), "-af", f"silencedetect=noise={SILENCE_NOISE}:d={d}", "-f", "null", "-"])
    starts = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", err)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", err)]
    out: list[tuple[float, float]] = []
    for k, s in enumerate(starts):
        e = ends[k] if k < len(ends) else duration
        out.append((round(max(0.0, s), 3), round(min(duration, e), 3)))
    return out


def pauses(path: str | Path, duration: float) -> tuple[list[tuple[float, float]], float]:
    """Pauses with the plan's rule for sparse maps. Returns the pauses and the `d` used."""
    found = silences(path, duration, SILENCE_D)
    if duration > 0 and len(found) < duration / PAUSE_EVERY_SECONDS:
        return silences(path, duration, SILENCE_D_SPARSE), SILENCE_D_SPARSE
    return found, SILENCE_D


def quiet_threshold(frame_levels: np.ndarray) -> float | None:
    """The level (dBFS) under which a 10 ms frame is quiet, from this voiceover's own noise floor (10th percentile)
    and speech level (90th): 10 dB over the floor, but between 40 and 20 dB under the speech. None when the audio
    has no clear speech over its floor."""
    if frame_levels.size < 10:
        return None
    floor = float(np.percentile(frame_levels, 10))
    speech = float(np.percentile(frame_levels, 90))
    if speech - floor < QUIET_BELOW_SPEECH:
        return None
    return min(speech - QUIET_BELOW_SPEECH, max(floor + QUIET_ABOVE_FLOOR, speech - QUIET_DEEPEST))


def quiet_runs(samples: np.ndarray, rate: int, min_seconds: float = QUIET_MIN) -> list[tuple[float, float]]:
    """Pauses measured against the voiceover's own noise floor: runs of quiet 10 ms frames lasting 0.15 s or more."""
    n = int(QUIET_FRAME * rate)
    if n <= 0 or len(samples) < n * 10:
        return []
    mono = samples if samples.ndim == 1 else samples.mean(axis=1)
    frames = mono[: len(mono) // n * n].reshape(-1, n).astype(np.float64)
    levels = 20 * np.log10(np.maximum(np.sqrt(np.mean(frames**2, axis=1)), 1e-6))
    thr = quiet_threshold(levels)
    if thr is None:
        return []
    quiet = levels < thr
    padded = np.concatenate([[False], quiet, [False]])
    edges = np.flatnonzero(np.diff(padded.astype(np.int8)))
    out: list[tuple[float, float]] = []
    for a, b in zip(edges[0::2], edges[1::2]):
        if (b - a) * QUIET_FRAME >= min_seconds - 1e-9:
            out.append((round(a * QUIET_FRAME, 3), round(b * QUIET_FRAME, 3)))
    return out


def merge_pauses(*lists: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """One sorted list of pauses; overlapping ones are joined."""
    out: list[tuple[float, float]] = []
    for a, b in sorted((round(float(a), 3), round(float(b), 3)) for lst in lists for a, b in lst):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def long_silences(found: list[tuple[float, float]], duration: float) -> list[dict[str, float | str]]:
    """Silences worth a listen: more than 1.0 s at the start, 2.0 s or more inside (the tail is not counted)."""
    out: list[dict[str, float | str]] = []
    for s, e in found:
        length = round(e - s, 2)
        if s <= 0.05:
            if length > LONG_AT_START:
                out.append({"start": s, "end": e, "seconds": length, "where": "start"})
        elif e >= duration - 0.05:
            continue
        elif length >= LONG_INSIDE:
            out.append({"start": s, "end": e, "seconds": length, "where": "inside"})
    return out


def clip_points(samples: np.ndarray, rate: int) -> list[dict[str, float | int]]:
    """Seconds where the audio hits full scale in runs of 3+ samples more than 5 times."""
    hot = np.abs(samples) >= FULL_SCALE
    if not hot.any():
        return []
    # Start and end of each run of hot samples.
    padded = np.concatenate([[False], hot, [False]])
    edges = np.flatnonzero(np.diff(padded.astype(np.int8)))
    starts, ends = edges[0::2], edges[1::2]
    runs = starts[(ends - starts) >= CLIP_RUN]
    if len(runs) == 0:
        return []
    seconds = (runs // rate).astype(int)
    counts = np.bincount(seconds)
    flagged = np.flatnonzero(counts > CLIP_RUNS_PER_SECOND)
    # Neighbouring flagged seconds are one place to listen to.
    out: list[dict[str, float | int]] = []
    for sec in flagged:
        if out and int(sec) - int(out[-1]["last"]) <= 1:
            out[-1]["last"] = int(sec)
            out[-1]["runs"] = int(out[-1]["runs"]) + int(counts[sec])
            continue
        first = float(runs[seconds == sec][0]) / rate
        out.append({"at": round(first, 2), "last": int(sec), "runs": int(counts[sec])})
    return [{"at": p["at"], "runs": p["runs"]} for p in out]


@dataclass
class IntakeMeasures:
    duration: float
    lufs: float | None
    true_peak_db: float | None
    pauses: list[tuple[float, float]]
    pause_d: float
    long_silences: list[dict[str, float | str]] = field(default_factory=list)
    clip_points: list[dict[str, float | int]] = field(default_factory=list)
