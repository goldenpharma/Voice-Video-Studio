"""Recordings for the Phase 13 tests: the synthetic voice (one beep per word, tests/audio_fixtures.py) laid under a
moving test picture, so cuts can be checked frame by frame and sample by sample."""

from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np

from studio_worker.voice import audio
from tests import audio_fixtures as fx


def recording(tmp: Path, samples: np.ndarray, name: str = "rec.mp4", size: str = "320x180", fps: int = 30) -> Path:
    wav = audio.write_wav(tmp / f"{name}.wav", samples)
    out = tmp / name
    seconds = len(samples) / fx.RATE
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=size={size}:rate={fps}:duration={seconds:.3f}",
         "-i", str(wav), "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "128k", "-shortest", str(out)],
        capture_output=True,
        check=False,
    )
    assert r.returncode == 0, r.stderr.decode()[-400:]
    return out
