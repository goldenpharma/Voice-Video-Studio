"""Photo treatments (Phase 8), as in the owner's mobile-failure skill:

- photo_card: the photo on a white card (border 3% of the width) with a soft shadow. The tilt is set later by the
  render engine, so the card is made straight.
- cutout: flood-fills the light background from the border (tolerance from the "Clean edges" slider), feathers the
  alpha 2–4 px and drops a shadow, so an object floats on the paper. Best for objects on plain backgrounds.
- crop: a box in fractions of the photo (used to trim watermark margins); applied before the other treatments.
- portrait windows: for a photo taller than wide, the 16:9 windows a pan slides through, top to bottom.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

MAX_SIDE = 2400
MARK = (255, 0, 254)
DEFAULT_TOLERANCE = 18


def fit(im: Image.Image, max_side: int = MAX_SIDE) -> Image.Image:
    w, h = im.size
    k = max_side / max(w, h)
    return im.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS) if k < 1 else im


def clean_crop(crop: Any) -> dict[str, float] | None:
    if not isinstance(crop, dict):
        return None
    try:
        x, y, w, h = (float(crop.get(k, 0)) for k in ("x", "y", "w", "h"))
    except (TypeError, ValueError):
        return None
    x, y = min(max(x, 0.0), 0.95), min(max(y, 0.0), 0.95)
    w, h = min(max(w, 0.05), 1.0 - x), min(max(h, 0.05), 1.0 - y)
    if w >= 0.999 and h >= 0.999:
        return None
    return {"x": round(x, 4), "y": round(y, 4), "w": round(w, 4), "h": round(h, 4)}


def apply_crop(im: Image.Image, crop: dict[str, float] | None) -> Image.Image:
    if not crop:
        return im
    W, H = im.size
    box = (round(crop["x"] * W), round(crop["y"] * H), round((crop["x"] + crop["w"]) * W), round((crop["y"] + crop["h"]) * H))
    return im.crop(box)


def _shadowed(layer: Image.Image, alpha: Image.Image, blur: float, offset: tuple[int, int], strength: float) -> Image.Image:
    """Puts `layer` (RGBA) over a soft shadow made from `alpha`, on a transparent canvas with room for the shadow."""
    pad = int(blur * 3 + max(abs(offset[0]), abs(offset[1])))
    w, h = layer.size
    canvas = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    shadow_a = Image.new("L", canvas.size, 0)
    shadow_a.paste(alpha.point(lambda v: int(v * strength)), (pad + offset[0], pad + offset[1]))
    shadow_a = shadow_a.filter(ImageFilter.GaussianBlur(blur))
    shadow = Image.new("RGBA", canvas.size, (24, 24, 28, 0))
    shadow.putalpha(shadow_a)
    canvas = Image.alpha_composite(canvas, shadow)
    top = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    top.paste(layer, (pad, pad))
    return Image.alpha_composite(canvas, top)


def photo_card(im: Image.Image, max_side: int = MAX_SIDE) -> Image.Image:
    src = fit(im.convert("RGB"), max_side)
    w, h = src.size
    b = max(2, round(w * 0.03))
    card = Image.new("RGBA", (w + 2 * b, h + 2 * b), (255, 255, 255, 255))
    card.paste(src, (b, b))
    alpha = Image.new("L", card.size, 255)
    s = max(4.0, card.width * 0.012)
    return _shadowed(card, alpha, blur=s, offset=(round(s * 0.5), round(s * 0.9)), strength=0.45)


def background_mask(rgb: Image.Image, tolerance: int = DEFAULT_TOLERANCE) -> np.ndarray:
    """True where the light background connected to the border is. Seeds every ~1% along the border."""
    work = rgb.copy()
    w, h = work.size
    step = max(4, min(w, h) // 100)
    seeds = [(x, 0) for x in range(0, w, step)] + [(x, h - 1) for x in range(0, w, step)]
    seeds += [(0, y) for y in range(0, h, step)] + [(w - 1, y) for y in range(0, h, step)]
    px = work.load()
    thresh = max(2, int(tolerance)) * 3  # Pillow sums the channel differences
    for sx, sy in seeds:
        c = px[sx, sy]
        if c == MARK:
            continue
        if (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) < 150:  # only light backgrounds are removed
            continue
        ImageDraw.floodfill(work, (sx, sy), MARK, thresh=thresh)
    arr = np.asarray(work)
    return np.all(arr == np.array(MARK, dtype=arr.dtype), axis=2)


def cutout(im: Image.Image, tolerance: int = DEFAULT_TOLERANCE, max_side: int = MAX_SIDE) -> tuple[Image.Image, str | None]:
    """Returns the cut-out (RGBA with a drop shadow, trimmed) and a plain note when no plain background was found."""
    rgb = fit(im.convert("RGB"), max_side)
    bg = background_mask(rgb, tolerance)
    share = float(bg.mean())
    note = None
    if share < 0.03:
        note = "No plain background was found around the object. Try 'Clean edges more', or use Photo card."
    elif share > 0.97:
        note = "The object could not be told apart from the background. Try 'Clean edges less', or use Photo card."
    alpha = Image.fromarray(np.where(bg, 0, 255).astype(np.uint8), "L")
    feather = 2 + 2 * min(1.0, max(rgb.size) / 2000)
    alpha = alpha.filter(ImageFilter.GaussianBlur(feather))
    layer = rgb.convert("RGBA")
    layer.putalpha(alpha)
    box = alpha.point(lambda v: 255 if v > 8 else 0).getbbox()
    if box and note is None:
        pad = round(feather * 2)
        box = (max(0, box[0] - pad), max(0, box[1] - pad), min(rgb.width, box[2] + pad), min(rgb.height, box[3] + pad))
        layer, alpha = layer.crop(box), alpha.crop(box)
    s = max(4.0, max(layer.size) * 0.015)
    return _shadowed(layer, alpha, blur=s, offset=(round(s * 0.4), round(s * 0.8)), strength=0.35), note


def portrait_windows(width: int, height: int, steps: int = 3) -> list[dict[str, int]]:
    """The 16:9 windows a portrait pan slides down the photo, top to bottom (empty for a wide photo)."""
    wh = round(width * 9 / 16)
    if height <= width or steps < 2:
        return []
    return [{"x": 0, "y": round((height - wh) * k / (steps - 1)), "w": width, "h": wh} for k in range(steps)]
