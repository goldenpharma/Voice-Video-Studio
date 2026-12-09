"""Screen-recording footage for the cards look (Phase 10), after the owner's comparison skill.

- Frames are extracted ONCE per recording at 15 fps, 1280 px wide, into the worker cache
  (`ffmpeg -vf fps=15,scale=1280:-2`), and reused by every scene and every later build. The cache is purged with the
  rest of the render cache after 24 hours (rule 6).
- Loop time inside a section: t0 + ((t × speed) mod (t1 − t0)), hard-limited to the section, so a loop never shows a
  moment outside the section the voice is talking about (the skill's 21.5 s lesson).
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from collections import OrderedDict
from pathlib import Path

from PIL import Image

from ..common.errors import JobError

FPS = 15
WIDTH = 1280
AI_WIDTH = 1920  # AI clips (Phase 11) keep their full 1080p width
EPS = 1e-6


def footage_root() -> Path:
    from .pipeline import cache_root

    return cache_root().parent / "footage"


def loop_time(t: float, t0: float, t1: float, speed: float = 1.0) -> float:
    """The source time shown at scene time t: t0 + ((t × speed) mod (t1 − t0)), snapped to a source frame whose own
    time is inside [t0, t1) — so not even the frame just before the section's start can show."""
    import math

    t0, t1 = float(t0), float(t1)
    span = max(1.0 / FPS, t1 - t0)
    st = t0 + ((max(0.0, float(t)) * max(0.01, float(speed))) % span)
    first = math.ceil(t0 * FPS - EPS)
    last = max(first, math.ceil(t1 * FPS - EPS) - 1)
    f = min(max(int(st * FPS + EPS), first), last)
    return f / FPS + EPS


def frame_index(st: float) -> int:
    """1-based frame number holding source time st (ffmpeg's fps filter puts frame n at (n − 1) / 15 s)."""
    return int(st * FPS + EPS) + 1


def folder_for(key: str) -> Path:
    return footage_root() / "".join(c for c in key if c.isalnum() or c in "-_")[:80]


def cached(key: str) -> Path | None:
    f = folder_for(key)
    return f if (f / "done.json").exists() else None


def extract(video: Path, key: str, width: int = WIDTH) -> Path:
    """The 15 fps frame folder for a recording, made once (key = the recording's asset id)."""
    folder = folder_for(key)
    done = folder / "done.json"
    if done.exists():
        return folder
    tmp = folder.with_name(folder.name + f".part{os.getpid()}")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(video), "-vf", f"fps={FPS},scale={width}:-2", "-q:v", "3", str(tmp / "%05d.jpg")],
        capture_output=True,
        timeout=3000,
        check=False,
    )
    count = len(list(tmp.glob("*.jpg")))
    if r.returncode != 0 or count == 0:
        shutil.rmtree(tmp, ignore_errors=True)
        raise JobError("not_video", "could not read the recording's frames")
    with Image.open(tmp / "00001.jpg") as im:
        size = im.size
    (tmp / "done.json").write_text(json.dumps({"count": count, "fps": FPS, "width": size[0], "height": size[1]}))
    if folder.exists():
        shutil.rmtree(folder, ignore_errors=True)
    os.replace(tmp, folder)
    return folder


class FrameSet:
    """Reads extracted frames by source time, with a small cache."""

    def __init__(self, folder: str | Path, keep: int = 48) -> None:
        self.folder = Path(folder)
        meta = json.loads((self.folder / "done.json").read_text())
        self.count = int(meta["count"])
        self.size = (int(meta["width"]), int(meta["height"]))
        self.duration = self.count / FPS
        self._cache: OrderedDict[int, Image.Image] = OrderedDict()
        self._keep = keep
        self.read: list[float] = []  # source times read (tests check loops stay inside their section)

    def frame(self, st: float) -> Image.Image:
        self.read.append(st)
        idx = min(self.count, max(1, frame_index(st)))
        if idx in self._cache:
            self._cache.move_to_end(idx)
            return self._cache[idx]
        with Image.open(self.folder / f"{idx:05d}.jpg") as im:
            fr = im.convert("RGB")
        self._cache[idx] = fr
        if len(self._cache) > self._keep:
            self._cache.popitem(last=False)
        return fr
