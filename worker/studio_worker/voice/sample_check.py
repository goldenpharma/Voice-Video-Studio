"""Checks the owner's voice sample before cloning: length, clipping, loudness, one speaker (simple energy check only).

Every message says the measured value ("Your recording is 11 seconds. It needs at least 20.").
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from . import audio

MIN_SECONDS = 20.0
MAX_SECONDS = 60.0
CLIP_LEVEL = 0.99
CLIP_MAX_PERCENT = 0.1
SPEECH_DB = -50.0  # frames louder than this count as speech
QUIET_DB = -35.0  # typical speech level must be above this
MIN_SPEECH_PERCENT = 40.0
MAX_SPREAD_DB = 30.0  # loud vs quiet speech frames (10th to 90th percentile)


@dataclass
class SampleReport:
    seconds: float
    clipped_percent: float
    speech_db: float
    speech_percent: float
    spread_db: float
    problems: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.problems

    def measures(self) -> dict[str, float]:
        return {
            "seconds": self.seconds,
            "clipped_percent": self.clipped_percent,
            "speech_db": self.speech_db,
            "speech_percent": self.speech_percent,
            "spread_db": self.spread_db,
        }


def check_sample(samples: np.ndarray) -> SampleReport:
    seconds = round(len(samples) / audio.RATE, 1)
    clipped = round(100.0 * float(np.mean(np.abs(samples) >= CLIP_LEVEL)) if len(samples) else 0.0, 2)
    db = audio.frame_db(samples)
    speech = db[db > SPEECH_DB]
    speech_percent = round(100.0 * len(speech) / max(1, len(db)), 1)
    speech_db = round(float(np.median(speech)) if len(speech) else -120.0, 1)
    spread = round(float(np.percentile(speech, 90) - np.percentile(speech, 10)) if len(speech) >= 10 else 0.0, 1)
    r = SampleReport(seconds, clipped, speech_db, speech_percent, spread)
    if seconds < MIN_SECONDS:
        r.problems.append(f"Your recording is {seconds:g} seconds. It needs at least {MIN_SECONDS:g}.")
    elif seconds > MAX_SECONDS:
        r.problems.append(f"Your recording is {seconds:g} seconds. It needs to be {MAX_SECONDS:g} seconds or less.")
    if clipped > CLIP_MAX_PERCENT:
        r.problems.append(f"Your recording is too loud: {clipped:g}% of it is clipped. Record a little further from the microphone.")
    if speech_db < QUIET_DB:
        r.problems.append(f"Your recording is too quiet (speech level {speech_db:g} dB, needs at least {QUIET_DB:g} dB). Record closer to the microphone.")
    elif speech_percent < MIN_SPEECH_PERCENT:
        r.problems.append(f"Only {speech_percent:g}% of your recording has speech in it. Talk for the whole recording.")
    elif spread > MAX_SPREAD_DB:
        r.problems.append(
            f"Your recording may have more than one voice or loud background noise (loudness changes by {spread:g} dB). "
            "Record only your own voice in a quiet room."
        )
    return r
