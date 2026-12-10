"""Kinds every look can use (Phase 10): `recording` (a screen recording full screen) and the AI kinds.

- recording: the recording's frames (footage.py, 15 fps) fitted inside the frame on the look's background, looping
  inside its section (spec.side + spec.section in the cards look, or spec.segment t0/t1 for a recording attached to
  the scene), with an optional small label chip. Drawn at 15 fps like the source.
- ai_picture (Phase 11): the painted picture scaled to cover 1920×1080 with its move (push-in, pull-out, pan left,
  pan right, still with sway). The doodle look shows it inside a photo card by default (spec.frame "card"), or full
  screen (spec.frame "full"); every other look shows it full screen.
- ai_clip (Phase 11): the clip (re-encoded to 1920×1080 by the ai.clip job; frames extracted once at 15 fps like a
  recording) plays once, then its last frame holds with a 3% push-in when the scene is longer than the clip.
- Not painted yet: a quiet card in the look's own colours (no words about AI, rule 3). The app keeps the full film
  from being built until every AI scene has its picture or clip (Build tab readiness).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

from .. import anim, photo
from ..footage import FPS as FOOTAGE_FPS
from ..footage import FrameSet, loop_time
from ..timeline import H, W

SHARED_KINDS = ("recording", "ai_picture", "ai_clip")
AI_KINDS = ("ai_picture", "ai_clip")
AI_MOVES = ("push_in", "pull_out", "pan_left", "pan_right", "sway")
CLIP_HOLD_PUSH = 0.03
AI_CLIP_WIDTH = 1920  # AI clip frames are extracted at full width (recordings use 1280)


@dataclass
class AiMedia:
    kind: str  # "picture" | "clip"
    image: Image.Image | None = None
    full: np.ndarray | None = None
    move: str = "push_in"
    clip: FrameSet | None = None


def ai_slot(scene: dict[str, Any]) -> dict[str, Any] | None:
    slots = scene.get("slots") if isinstance(scene.get("slots"), dict) else {}
    main = slots.get("main")
    return main if isinstance(main, dict) and main.get("file") else None


def ai_footage_name(file_key: str) -> str:
    return f"ai:{file_key}"


def ai_move(spec: dict[str, Any]) -> str:
    m = str(spec.get("move") or "push_in")
    return m if m in AI_MOVES else "push_in"


def load_ai(scene: dict[str, Any], files: dict[str, str], footage: dict[str, str]) -> AiMedia | None:
    """The scene's painted picture or clip, ready to draw; None when it is not made yet."""
    kind = str(scene.get("kind") or "")
    spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
    slot = ai_slot(scene)
    if kind not in AI_KINDS or slot is None:
        return None
    if kind == "ai_clip":
        folder = (footage or {}).get(ai_footage_name(str(slot["file"])))
        return AiMedia("clip", clip=FrameSet(folder)) if folder else None
    path = (files or {}).get(str(slot["file"]))
    if not path:
        return None
    im = photo.open_photo(path).convert("RGB")
    return AiMedia("picture", image=im, full=photo.cover(im), move=ai_move(spec))


def _cover_frame(fr: Image.Image) -> np.ndarray:
    if fr.size != (W, H):
        k = max(W / fr.width, H / fr.height)
        big = fr.resize((max(W, int(round(fr.width * k))), max(H, int(round(fr.height * k)))), Image.BILINEAR)
        x, y = (big.width - W) // 2, (big.height - H) // 2
        fr = big.crop((x, y, x + W, y + H))
    return np.asarray(fr, dtype=np.float32)


def ai_frame(media: AiMedia, t: float, dur: float) -> np.ndarray:
    """One full-screen frame (float32 H×W×3) of an AI picture or clip at scene time t of a dur-second scene."""
    if media.kind == "picture" and media.full is not None:
        return photo.full_frame(media.full, t, dur, media.move)
    fs = media.clip
    assert fs is not None
    last = (fs.count - 1) / FOOTAGE_FPS
    if t <= last:  # plays once
        return _cover_frame(fs.frame(t))
    hold = max(0.1, dur - last)  # then holds the last frame with a gentle 3% push-in
    return anim.push_in(_cover_frame(fs.frame(last)), t - last, hold, CLIP_HOLD_PUSH)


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
