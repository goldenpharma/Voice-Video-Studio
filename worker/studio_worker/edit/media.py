"""Edit by text: reading a recording (probe, fingerprint, silence map, pauses between words) and the browser proxy.

- Silence map: silencedetect noise=-35dB d=0.3 (Phase 13 plan).
- Pauses: the silent part between two words (the largest silence inside their gap), plus before the first word and
  after the last; only these are offered to "Shorten pauses", so every removed bit is silence (rule 17).
- Proxy: 720p H.264 with a keyframe every 0.5 s (smooth skipping in the browser), AAC 128 kbps; audio-only sources
  get an M4A proxy. Working file (24 hours, rule 6).
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
from fractions import Fraction
from pathlib import Path
from typing import Any

from ..common.errors import JobError

SILENCE_NOISE = "-35dB"
SILENCE_D = 0.3
MIN_PAUSE = 0.3
PROXY_HEIGHT = 720
MIB = 1024 * 1024


def _run(args: list[str], timeout: int = 1700) -> subprocess.CompletedProcess[bytes]:
    try:
        return subprocess.run(args, capture_output=True, timeout=timeout, check=False)
    except FileNotFoundError as exc:  # pragma: no cover - ffmpeg is in every worker image
        raise JobError("job_error", "ffmpeg missing") from exc
    except subprocess.TimeoutExpired as exc:
        raise JobError("worker_timeout", "ffmpeg took too long") from exc


def probe(path: Path) -> dict[str, Any]:
    """Duration, picture size and frame rate; `has_video` False for audio files. Neither sound nor picture → not_media."""
    out = _run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)], timeout=120)
    try:
        data = json.loads(out.stdout or b"{}")
    except json.JSONDecodeError as e:
        raise JobError("not_media", "probe unreadable") from e
    streams = data.get("streams") or []
    video = next((s for s in streams if s.get("codec_type") == "video" and (s.get("disposition") or {}).get("attached_pic") != 1), None)
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    if out.returncode != 0 or (not video and not has_audio):
        raise JobError("not_media", "no sound or picture")
    fps = 0.0
    if video:
        for key in ("avg_frame_rate", "r_frame_rate"):
            try:
                fps = float(Fraction(str(video.get(key) or "0")))
            except (ValueError, ZeroDivisionError):
                fps = 0.0
            if fps > 0:
                break
    duration = float(data.get("format", {}).get("duration") or (video or {}).get("duration") or 0)
    return {
        "has_video": bool(video),
        "has_audio": has_audio,
        "width": int((video or {}).get("width") or 0),
        "height": int((video or {}).get("height") or 0),
        "fps": round(fps, 3) if fps > 0 else 0.0,
        "duration": round(duration, 3),
    }


def fingerprint(path: Path) -> str:
    """`<bytes>:<sha-256 of the first MiB>` — the browser works out the same before uploading again."""
    p = Path(path)
    with p.open("rb") as f:
        head = f.read(MIB)
    return f"{p.stat().st_size}:{hashlib.sha256(head).hexdigest()}"


def silence_map(wav: Path, duration: float) -> list[tuple[float, float]]:
    r = _run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(wav), "-af", f"silencedetect=noise={SILENCE_NOISE}:d={SILENCE_D}", "-f", "null", "-"])
    if r.returncode != 0:
        raise JobError("audio_unreadable", "could not read the audio")
    err = r.stderr.decode("utf-8", "replace")
    starts = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", err)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", err)]
    out: list[tuple[float, float]] = []
    for k, s in enumerate(starts):
        e = ends[k] if k < len(ends) else duration
        out.append((round(max(0.0, s), 3), round(min(duration, e), 3)))
    return out


def word_pauses(words: list[dict[str, Any]], silences: list[tuple[float, float]], duration: float) -> list[dict[str, Any]]:
    """The silent part of each gap between words (i = word before; -1 before the first word)."""
    if not words:
        return []
    gaps: list[tuple[int, float, float]] = [(-1, 0.0, float(words[0]["s"]))]
    for i in range(len(words) - 1):
        gaps.append((i, float(words[i]["e"]), float(words[i + 1]["s"])))
    gaps.append((len(words) - 1, float(words[-1]["e"]), float(duration)))
    out: list[dict[str, Any]] = []
    k = 0
    for i, a, b in gaps:
        if b - a < MIN_PAUSE:
            continue
        while k < len(silences) and silences[k][1] <= a:
            k += 1
        best: tuple[float, float] | None = None
        j = k
        while j < len(silences) and silences[j][0] < b:
            s, e = max(a, silences[j][0]), min(b, silences[j][1])
            if e - s >= MIN_PAUSE and (best is None or e - s > best[1] - best[0]):
                best = (s, e)
            j += 1
        if best:
            out.append({"i": i, "s": round(best[0], 3), "e": round(best[1], 3)})
    return out


def make_proxy(src: Path, has_video: bool, out_dir: Path) -> Path:
    if not has_video:
        out = out_dir / "proxy.m4a"
        args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-vn", "-ac", "2", "-ar", "48000", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(out)]
    else:
        out = out_dir / "proxy.mp4"
        args = [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src),
            "-map", "0:v:0", "-map", "0:a:0?",
            "-vf", f"scale=-2:'min({PROXY_HEIGHT},ih)'",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p",
            "-force_key_frames", "expr:gte(t,n_forced*0.5)", "-sc_threshold", "0",
            "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", str(out),
        ]
    r = _run(args)
    if r.returncode != 0 or not out.exists():
        raise JobError("render_failed", "could not make the preview copy")
    return out


def poster(src: Path, duration: float, out_dir: Path) -> Path | None:
    at = max(0.0, min(1.0, duration / 2))
    frame = out_dir / "poster.jpg"
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{at:.3f}", "-i", str(src), "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", str(frame)], timeout=120)
    return frame if r.returncode == 0 and frame.exists() else None
