"""Frame maths for every render engine (Phase 9).

Frame counts are rounded on the whole timeline, never per scene: scene i covers frames
[round(t0_i*30), round(t0_{i+1}*30)), and the last scene ends at round(audio_duration*30). So every cut is within
half a frame (0.017 s) of its planned time, the drift never adds up, and the video is round(duration*30) frames long.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

FPS = 30
W, H = 1920, 1080

# The 2-minute sample (Assumed A9.1): the voice pause nearest 2:05, between 1:50 and 2:15.
SAMPLE_TARGET = 125.0
SAMPLE_MIN = 110.0
SAMPLE_MAX = 135.0


@dataclass(frozen=True)
class Span:
    index: int
    f0: int
    f1: int

    @property
    def frames(self) -> int:
        return self.f1 - self.f0


def frame_of(t: float, fps: int = FPS) -> int:
    return int(round(float(t) * fps))


def total_frames(duration: float, fps: int = FPS) -> int:
    return frame_of(duration, fps)


def spans(starts: Sequence[float], duration: float, fps: int = FPS) -> list[Span]:
    """One frame span per scene from the scene start times and the audio length. The first scene starts at frame 0."""
    if not starts:
        return []
    end = total_frames(duration, fps)
    bounds = [0] + [min(frame_of(t, fps), end) for t in starts[1:]] + [end]
    out: list[Span] = []
    for i in range(len(starts)):
        f0, f1 = bounds[i], max(bounds[i], bounds[i + 1])
        out.append(Span(i, f0, f1))
    return out


def max_drift(starts: Sequence[float], duration: float, fps: int = FPS) -> float:
    """Largest gap in seconds between a planned scene start and the frame it lands on (and the end)."""
    sp = spans(starts, duration, fps)
    gaps = [abs(s.f0 / fps - (0.0 if s.index == 0 else float(starts[s.index]))) for s in sp]
    gaps.append(abs(total_frames(duration, fps) / fps - duration))
    return max(gaps) if gaps else 0.0


def cut_at(sp: list[Span], end_frame: int) -> list[Span]:
    """Spans truncated at `end_frame` (the sample): scenes after it are dropped, the one across it is shortened."""
    out: list[Span] = []
    for s in sp:
        if s.f0 >= end_frame:
            break
        out.append(Span(s.index, s.f0, min(s.f1, end_frame)))
    return [s for s in out if s.frames > 0]


def sample_end(pauses: Sequence[Sequence[float]], scene_starts: Sequence[float], duration: float) -> float:
    """Where the 2-minute sample stops: a cut point (scene start inside a pause, else a pause middle) nearest 125 s,
    between 110 and 135 s. A film shorter than 135 s is sampled whole."""
    if duration <= SAMPLE_MAX:
        return float(duration)
    mids = [(float(a) + float(b)) / 2 for a, b in pauses if SAMPLE_MIN <= (float(a) + float(b)) / 2 <= SAMPLE_MAX]
    in_pause = [float(t) for t in scene_starts if SAMPLE_MIN <= float(t) <= SAMPLE_MAX and any(float(a) - 0.05 <= float(t) <= float(b) + 0.05 for a, b in pauses)]
    for pool in (in_pause, mids, [float(t) for t in scene_starts if SAMPLE_MIN <= float(t) <= SAMPLE_MAX]):
        if pool:
            return min(pool, key=lambda t: (abs(t - SAMPLE_TARGET), t))
    return SAMPLE_TARGET


def chapter_at(chapters: Sequence[dict], t: float) -> dict | None:
    """The chapter being spoken at time t (chapters: [{no, title, t0}] in order)."""
    hit = None
    for c in chapters:
        if float(c.get("t0", 0)) <= t + 1e-6:
            hit = c
    return hit or (chapters[0] if chapters else None)
