"""Real photos inside doodle scenes (Phase 9), using the Phase 8 treatments:

- full frame: the photo fills 1920×1080 with a slow push-in (or a pull-out, pan left/right, or a still sway); a portrait photo pans a 16:9
  window down the frame instead of being cropped and blown up (owner's skill);
- photo card / cut-out: the made files (white card with shadow; object cut out with shadow) placed in a layout slot,
  tilted a little and swaying gently;
- rule 18 again at render time: a photo too narrow for full screen (gate small_only) is shown as a photo card instead.
- "Photo missing": a grey placeholder, allowed in the 2-minute sample only (never in the full video).
"""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

from ..assets.treat import apply_crop, clean_crop, photo_card
from .anim import clamp
from .canvas import GREY, INK, TINT_GREY, Pen, canvas, done
from .timeline import H, W

FULL_MOVE = 0.06  # push-in / pan amount over a scene
CARD_TILT = -3.0


def open_photo(path: str | Path, crop: dict | None = None) -> Image.Image:
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        im.load()
        out = im.convert("RGBA") if im.mode in ("RGBA", "LA", "P") else im.convert("RGB")
    return apply_crop(out, clean_crop(crop)) if crop else out


def cover(im: Image.Image, margin: float = FULL_MOVE) -> np.ndarray:
    """The photo scaled to cover the frame with room for the move (float32 RGB)."""
    rgb = im.convert("RGB")
    k = max(W * (1 + margin) / rgb.width, H * (1 + margin) / rgb.height)
    big = rgb.resize((max(W, int(round(rgb.width * k))), max(H, int(round(rgb.height * k)))), Image.LANCZOS)
    return np.asarray(big, dtype=np.float32)


def portrait_cover(im: Image.Image) -> np.ndarray:
    """A tall photo scaled to the frame width; the window slides top to bottom."""
    rgb = im.convert("RGB")
    k = W / rgb.width
    return np.asarray(rgb.resize((W, max(H, int(round(rgb.height * k)))), Image.LANCZOS), dtype=np.float32)


def full_frame(src: np.ndarray, ts: float, dur: float, move: str) -> np.ndarray:
    """One frame of a full-screen photo at time ts of a dur-second scene."""
    p = clamp(ts / max(dur, 0.1))
    h, w = src.shape[:2]
    if move == "portrait":
        y = (h - H) * p
        m = np.float32([[1, 0, 0], [0, 1, -y]])
        return cv2.warpAffine(src, m, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    if move in ("pan_left", "pan_right"):
        span = w - W
        x = span * (p if move == "pan_left" else 1 - p)
        y = (h - H) / 2
        m = np.float32([[1, 0, -x], [0, 1, -y]])
        return cv2.warpAffine(src, m, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    base = max(W / w, H / h)  # scale that exactly covers the frame
    grow = {"push_in": FULL_MOVE * p, "pull_out": FULL_MOVE * (1 - p), "sway": FULL_MOVE * 0.5}.get(move, 0.0)
    z = base * (1 + grow)
    cx, cy = w / 2, h / 2
    if move == "sway":  # still picture with a gentle sway (AI pictures, Phase 11): ±0.6° and a little drift
        import math

        ang = math.radians(0.6 * math.sin(2 * math.pi * ts / 6.0))
        c, s_ = math.cos(ang) * z, math.sin(ang) * z
        m = np.float32([[c, -s_, W / 2 - (c * cx - s_ * cy)], [s_, c, H / 2 - (s_ * cx + c * cy)]])
        return cv2.warpAffine(src, m, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    m = np.float32([[z, 0, W / 2 - z * cx], [0, z, H / 2 - z * cy]])
    return cv2.warpAffine(src, m, (W, H), flags=cv2.INTER_AREA if z < 1 else cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def card_image(path: str | Path, made: bool, crop: dict | None = None) -> Image.Image:
    """A photo card: the file made by asset.treat when there is one, else made here from the photo."""
    im = open_photo(path, None if made else crop)
    return im if made else photo_card(im, max_side=1400)


def missing(rng_seed: int, w: float = 900, h: float = 560, words: str = "Photo missing") -> Image.Image:
    """Grey placeholder (sample only)."""
    import random

    im = canvas(w, h)
    p = Pen(im, random.Random(rng_seed))
    p.round_rect(10, 10, w - 10, h - 10, 24, 6, GREY, TINT_GREY)
    p.line([(60, h - 60), (w * 0.38, h * 0.45), (w * 0.55, h * 0.62), (w * 0.7, h * 0.4), (w - 60, h - 60)], 6, GREY)
    p.circle(w * 0.25, h * 0.3, 40, 6, GREY)
    p.text(w / 2, h - 110, words, "plain", 56, w - 120, INK)
    return done(im)


