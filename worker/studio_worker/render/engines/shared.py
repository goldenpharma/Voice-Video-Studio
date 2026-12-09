"""Kinds every look can use (Phase 10): `recording` (a screen recording full screen) and the AI kinds.

- recording: the recording's frames (footage.py, 15 fps) fitted inside the frame on the look's background, looping
  inside its section (spec.side + spec.section in the cards look, or spec.segment t0/t1 for a recording attached to
  the scene), with an optional small label chip. Drawn at 15 fps like the source.
- ai_picture / ai_clip: until Phase 11 they show a quiet card in the look's own colours (no words about AI, rule 3).
"""

from __future__ import annotations

from typing import Any

import numpy as np
from PIL import Image, ImageDraw

from ..footage import FrameSet, loop_time
from ..timeline import H, W

SHARED_KINDS = ("recording", "ai_picture", "ai_clip")


def recording_window(spec: dict[str, Any], sections: dict[str, tuple[float, float]], fs: FrameSet) -> tuple[float, float]:
    sec = spec.get("section")
    if sec and str(sec) in sections:
        return sections[str(sec)]
    seg = spec.get("segment") if isinstance(spec.get("segment"), dict) else None
    if seg:
        try:
            t0, t1 = float(seg["t0"]), float(seg["t1"])
            if t1 > t0:
                return max(0.0, t0), min(fs.duration, t1)
        except (KeyError, TypeError, ValueError):
            pass
    return 0.0, max(0.2, fs.duration)


def recording_frame(fs: FrameSet, window: tuple[float, float], t: float, bg: tuple[int, int, int], label: str = "", col: tuple[int, int, int] = (40, 92, 180), font: Any = None) -> np.ndarray:
    """The recording fitted inside 1920×1080 (no crop, no stretch) on `bg`, at scene time t."""
    fr = fs.frame(loop_time(t, window[0], window[1]))
    k = min(W / fr.width, H / fr.height)
    size = (max(1, int(round(fr.width * k))), max(1, int(round(fr.height * k))))
    img = Image.new("RGB", (W, H), bg)
    img.paste(fr.resize(size, Image.BILINEAR), ((W - size[0]) // 2, (H - size[1]) // 2))
    if label and font is not None:
        d = ImageDraw.Draw(img)
        w = d.textlength(label, font=font) + 44
        d.rounded_rectangle([50, 50, 50 + w, 50 + font.size + 22], radius=(font.size + 22) // 2, fill=col)
        d.text((50 + w / 2, 50 + (font.size + 22) / 2), label, font=font, fill=(255, 255, 255), anchor="mm")
    return np.asarray(img, dtype=np.uint8).copy()
