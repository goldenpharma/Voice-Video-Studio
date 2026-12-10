"""Reading photos and recordings for the media library (Phase 8): metadata strip, previews, video probe and proxies."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from ..common.errors import JobError

PREVIEW_WIDTH = 440
PROXY_FPS = 15
# Very large images are refused rather than read (decompression bombs). 250 megapixels is far above any real photo.
Image.MAX_IMAGE_PIXELS = 250_000_000


def open_image(path: Path) -> Image.Image:
    """Opens a photo, turns it upright (EXIF orientation) and loads it. Not a photo → `not_image`."""
    try:
        im = Image.open(path)
        im.load()
        im = ImageOps.exif_transpose(im)
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError) as e:
        raise JobError("not_image", type(e).__name__) from e
    if im.width < 2 or im.height < 2:
        raise JobError("not_image", "image too small to read")
    return im


def clean_copy(im: Image.Image, out_dir: Path) -> tuple[Path, str]:
    """Saves the photo again with no metadata at all (EXIF, GPS, comments, ICC are dropped). PNG keeps transparency."""
    has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
    if has_alpha:
        out = out_dir / "original.png"
        im.convert("RGBA").save(out, "PNG", optimize=True)
        return out, "image/png"
    out = out_dir / "original.jpg"
    im.convert("RGB").save(out, "JPEG", quality=95, subsampling=0)
    return out, "image/jpeg"


def preview(im: Image.Image, out_dir: Path, width: int = PREVIEW_WIDTH, name: str = "preview.jpg") -> Path:
    w, h = im.size
    small = im.convert("RGB").resize((width, max(1, round(width * h / w))), Image.LANCZOS) if w > width else im.convert("RGB")
    out = out_dir / name
    small.save(out, "JPEG", quality=85)
    return out


def has_metadata(path: Path) -> bool:
    with Image.open(path) as im:
        return bool(im.info.get("exif")) or bool(im.getexif()) or "comment" in im.info


# ---------------------------------------------------------------- recordings


def _run(args: list[str], timeout: int = 1200) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(args, capture_output=True, timeout=timeout, check=False)


def probe(path: Path) -> dict[str, Any]:
    """Duration, size and frame rate of a recording. No video stream → `not_video`."""
    out = _run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)], timeout=120)
    try:
        data = json.loads(out.stdout or b"{}")
    except json.JSONDecodeError as e:
        raise JobError("not_video", "probe unreadable") from e
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    if out.returncode != 0 or not video:
        raise JobError("not_video", "no video stream")
    try:
        fps = float(Fraction(str(video.get("avg_frame_rate") or video.get("r_frame_rate") or "0")))
    except (ValueError, ZeroDivisionError):
        fps = 0.0
    duration = float(data.get("format", {}).get("duration") or video.get("duration") or 0)
    return {"width": int(video.get("width") or 0), "height": int(video.get("height") or 0), "fps": round(fps, 3), "duration": round(duration, 3)}


def strip_video(src: Path, out_dir: Path) -> Path:
    """Copies the recording with its metadata removed (no re-encode)."""
    ext = src.suffix.lower() if src.suffix.lower() in (".mp4", ".mov", ".webm") else ".mp4"
    out = out_dir / f"recording{ext}"
    extra = ["-movflags", "+faststart"] if ext in (".mp4", ".mov") else []
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-map", "0", "-map_metadata", "-1", "-c", "copy", *extra, str(out)])
    if r.returncode != 0 or not out.exists():
        raise JobError("not_video", "could not copy the recording")
    return out


def poster(src: Path, duration: float, out_dir: Path) -> Path:
    at = max(0.0, min(1.0, duration / 2))
    frame = out_dir / "poster.png"
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{at:.3f}", "-i", str(src), "-frames:v", "1", str(frame)], timeout=120)
    if r.returncode != 0 or not frame.exists():
        raise JobError("not_video", "could not read a frame")
    with Image.open(frame) as im:
        return preview(im, out_dir, name="poster.jpg")


def proxy_root() -> Path:
    root = os.environ.get("WORKER_PROXY_DIR")
    if root:
        return Path(root)
    scratch = os.environ.get("WORKER_SCRATCH_DIR")  # same default as common.runner.scratch_root()
    return (Path(scratch) if scratch else Path(tempfile.gettempdir()) / "dhamaka-scratch").parent / "proxies"


def proxy_frames(src: Path, key: str, fps: int = PROXY_FPS) -> tuple[str, int]:
    """A 15 fps frame set on the worker's cache for the cards engine (Phase 10). Deleted with the cache after 24 h."""
    folder = proxy_root() / key
    if folder.exists():
        shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-vf", f"fps={fps},scale=960:-2", "-q:v", "4", str(folder / "%05d.jpg")])
    if r.returncode != 0:
        raise JobError("not_video", "could not make the proxy frames")
    return key, len(list(folder.glob("*.jpg")))
