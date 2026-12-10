"""FFmpeg plumbing for the render engines (Phase 9).

- FrameWriter: raw RGB frames piped into libx264 (-preset veryfast -crf 20 -pix_fmt yuv420p -r 30), video only.
- concat: joins scene/segment files with stream copy (same encoder settings, so no re-encode).
- mux: the joined picture + the finished sound → AAC 192 kbps 48 kHz stereo, +faststart.
- durations: ffprobe stream lengths of the video and the audio.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np

from ..common.errors import JobError
from .timeline import FPS, H, W

X264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", str(FPS)]
AAC = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"]


def _run(args: list[str], timeout: int = 1500) -> subprocess.CompletedProcess[bytes]:
    try:
        return subprocess.run(args, capture_output=True, timeout=timeout, check=False)
    except FileNotFoundError as exc:  # pragma: no cover - ffmpeg is in every worker image
        raise JobError("job_error", "ffmpeg missing") from exc
    except subprocess.TimeoutExpired as exc:
        raise JobError("render_failed", "ffmpeg took too long") from exc


class FrameWriter:
    def __init__(self, out: Path, threads: int = 2) -> None:
        self.out = out
        self.frames = 0
        self.proc = subprocess.Popen(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", *X264, "-threads", str(threads), "-an", str(out)],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

    def write(self, frame: np.ndarray) -> None:
        assert self.proc.stdin is not None
        if frame.shape != (H, W, 3) or frame.dtype != np.uint8:
            raise JobError("render_failed", "frame has the wrong size")
        self.proc.stdin.write(frame.tobytes())
        self.frames += 1

    def close(self) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.close()
        code = self.proc.wait(timeout=600)
        if code != 0:
            raise JobError("render_failed", "the encoder stopped")

    def abort(self) -> None:
        try:
            if self.proc.stdin:
                self.proc.stdin.close()
        except OSError:
            pass
        self.proc.kill()


def concat(files: list[Path], out: Path) -> Path:
    lst = out.with_suffix(".txt")
    lst.write_text("".join(f"file '{str(f).replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'\n" for f in files), encoding="utf-8")
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(out)])
    if r.returncode != 0 or not out.exists():
        raise JobError("render_failed", "could not join the scenes")
    return out


def mux(video: Path, sound: Path, out: Path) -> Path:
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(video), "-i", str(sound), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", *AAC, "-movflags", "+faststart", str(out)])
    if r.returncode != 0 or not out.exists():
        raise JobError("render_failed", "could not add the sound")
    return out


def video_shape(path: Path) -> tuple[int, int, float] | None:
    """(width, height, frames per second) of the first video stream, or None when it cannot be read."""
    r = _run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "json", str(path)], timeout=120)
    if r.returncode != 0:
        return None
    streams = json.loads(r.stdout.decode("utf-8") or "{}").get("streams") or []
    if not streams:
        return None
    s = streams[0]
    try:
        num, _, den = str(s.get("r_frame_rate") or "0/1").partition("/")
        fps = float(num) / float(den or 1)
        return int(s.get("width") or 0), int(s.get("height") or 0), round(fps, 3)
    except (ValueError, ZeroDivisionError):
        return None


def durations(path: Path) -> tuple[float | None, float | None]:
    """(video seconds, audio seconds) from the stream headers."""
    r = _run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,duration,nb_frames", "-of", "json", str(path)], timeout=120)
    if r.returncode != 0:
        return None, None
    v = a = None
    for s in (json.loads(r.stdout.decode("utf-8") or "{}").get("streams") or []):
        d = s.get("duration")
        try:
            val = float(d) if d not in (None, "N/A") else None
        except ValueError:
            val = None
        if s.get("codec_type") == "video" and v is None:
            v = val
        elif s.get("codec_type") == "audio" and a is None:
            a = val
    return v, a


def frame_count(path: Path) -> int:
    r = _run(["ffprobe", "-v", "error", "-count_packets", "-select_streams", "v:0", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", str(path)], timeout=300)
    try:
        return int(r.stdout.decode().strip().split("\n")[0])
    except ValueError:
        return 0


def grab_frames(video: Path, times: list[float], out_dir: Path, width: int = 960) -> list[Path]:
    """One JPEG per timestamp from the finished video (contact sheet)."""
    out: list[Path] = []
    out_dir.mkdir(parents=True, exist_ok=True)
    for k, t in enumerate(times):
        p = out_dir / f"frame{k:03d}.jpg"
        r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{max(0.0, t):.3f}", "-i", str(video), "-frames:v", "1", "-vf", f"scale={width}:-2", "-q:v", "3", str(p)], timeout=120)
        if r.returncode != 0 or not p.exists():
            raise JobError("render_failed", "could not read a frame")
        out.append(p)
    return out


def copy_picture(video: Path, out: Path) -> Path:
    """The video stream of a finished file, copied bit for bit (no re-encode), without its sound (Phase 12 remix)."""
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(video), "-map", "0:v:0", "-c:v", "copy", "-an", str(out)])
    if r.returncode != 0 or not out.exists():
        raise JobError("render_failed", "could not read the finished video")
    return out
