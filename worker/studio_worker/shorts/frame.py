"""Tall (9:16) framing for Shorts (Phase 14). Everything is an FFmpeg filter graph on the finished long video, so a Short is
made in one decode → one encode, then the Phase 5 caption drawing is laid over it.

- Fit:  the whole picture across the width (1080 wide, its centre on the 608-px band whose top is at y=420) on a
        background chosen by the look: paper (doodle), cards paper (cards), dark (maps), or a blurred, darkened copy
        of the video (painted looks, recordings, Edit-by-text exports).
- Fill: the picture fills the full height (a 608×1080 window of a 1920×1080 video scaled ×1.777); the window's left–right
        place comes from the focus slider, or, with "Follow the action" (built videos), from each scene's centre with a
        smooth ease between scenes.
- The channel name sits small at the top (y = 250). No "AI illustration" or similar label is ever drawn (rule 3).
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

from ..render.captions import font

W, H = 1080, 1920
FPS = 30
FIT_TOP, FIT_H = 420, 608
NAME_Y = 250
CAPTION_CENTER = 1300 / 1920
EASE = 0.6  # seconds the Follow-the-action window takes to move between two scenes

PAPER = (250, 249, 246)
CARDS = (246, 245, 241)
DARK = (14, 16, 22)
INK = (24, 24, 28)
BACKGROUNDS: dict[str, tuple[int, int, int] | None] = {"doodle": PAPER, "cards": CARDS, "maps": DARK, "painted": None, "recording": None}


def background_of(look: str) -> tuple[int, int, int] | None:
    """A colour, or None for the blurred copy of the video."""
    return BACKGROUNDS.get(look, None)


def name_colour(look: str) -> tuple[int, int, int]:
    bg = background_of(look)
    return INK if bg is not None and sum(bg) > 300 else (245, 245, 245)


def _hex(c: tuple[int, int, int]) -> str:
    return "0x%02X%02X%02X" % c


def fit_graph(look: str, label_in: str = "0:v", label_out: str = "pic") -> str:
    """The Fit picture: background + the whole video across the width, centred on the 608-px band from y=420."""
    bg = background_of(look)
    mid = FIT_TOP + FIT_H // 2
    fg = f"[{label_in}]scale={W}:-2:flags=lanczos,setsar=1"
    if bg is None:
        return (
            f"[{label_in}]split=2[bgsrc][fgsrc];"
            f"[bgsrc]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},boxblur=40:3,eq=brightness=-0.22:saturation=0.8,setsar=1[bg];"
            f"[fgsrc]scale={W}:-2:flags=lanczos,setsar=1[fg];"
            f"[bg][fg]overlay=x=0:y='max(0,{mid}-h/2)':shortest=1,format=yuv420p[{label_out}]"
        )
    return (
        f"color=c={_hex(bg)}:s={W}x{H}:r={FPS}[bg];{fg}[fg];"
        f"[bg][fg]overlay=x=0:y='max(0,{mid}-h/2)':shortest=1,format=yuv420p[{label_out}]"
    )


def follow_expr(keys: list[tuple[float, float]], ease: float = EASE) -> str:
    """Centre (0..1 of the width) over the Short's clock: holds each scene's centre and eases (smoothstep) across
    each scene change. keys = [(scene start on the Short's clock, centre)], first one at 0. Same curve as centre_at."""
    keys = sorted(keys)
    if not keys:
        return "0.5"

    def ease_in(k: int) -> str:
        b, c1 = keys[k]
        c0 = keys[k - 1][1]
        p = f"((t-{b - ease / 2:.4f})/{ease:.4f})"
        return f"{c0:.4f}+({c1 - c0:.4f})*(3*{p}*{p}-2*{p}*{p}*{p})"

    def hold(k: int) -> str:
        """Valid from the end of scene k's ease (or 0) onwards."""
        if k + 1 >= len(keys):
            return f"{keys[k][1]:.4f}"
        nxt = keys[k + 1][0]
        return f"if(lt(t,{nxt - ease / 2:.4f}),{keys[k][1]:.4f},if(lt(t,{nxt + ease / 2:.4f}),{ease_in(k + 1)},{hold(k + 1)}))"

    return hold(0)


def centre_at(keys: list[tuple[float, float]], t: float, ease: float = EASE) -> float:
    """The same curve as follow_expr, in Python (tests and stills)."""
    keys = sorted(keys)
    if not keys:
        return 0.5
    c = keys[0][1]
    for k in range(1, len(keys)):
        b, c1 = keys[k]
        c0 = keys[k - 1][1]
        if t < b - ease / 2:
            return c
        if t < b + ease / 2:
            p = (t - (b - ease / 2)) / ease
            return c0 + (c1 - c0) * (3 * p * p - 2 * p * p * p)
        c = c1
    return c


def fill_graph(focus: float = 0.5, keys: list[tuple[float, float]] | None = None, label_in: str = "0:v", label_out: str = "pic") -> str:
    """The Fill picture: scaled to cover 1080×1920 and cropped; the window from the focus slider or the action."""
    if keys:
        x = f"'clip(({follow_expr(keys)})*iw-{W // 2},0,iw-{W})'"
    else:
        f = max(0.0, min(1.0, float(focus)))
        x = f"'(iw-{W})*{f:.4f}'"
    return f"[{label_in}]scale={W}:{H}:force_original_aspect_ratio=increase:flags=lanczos,crop={W}:{H}:x={x}:y=0,setsar=1,format=yuv420p[{label_out}]"


def name_png(name: str, look: str, out: Path) -> Path:
    """The channel name, small, centred at y = 250 (a full-size transparent layer)."""
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    text = (name or "").strip()[:60]
    if text:
        d = ImageDraw.Draw(img)
        f = font("Inter-SemiBold", 40)
        tw = d.textlength(text, font=f)
        col = name_colour(look)
        light = sum(col) > 380
        d.text(((W - tw) / 2, NAME_Y - 24), text, font=f, fill=(*col, 235), stroke_width=2 if light else 0, stroke_fill=(0, 0, 0, 200) if light else None)
    img.save(out)
    return out


# ---------------------------------------------------------------- Follow the action


def _spec_x(spec: Any) -> list[float]:
    """Any 0..1 x positions written in a scene spec (arrows, pins, labels)."""
    out: list[float] = []
    if isinstance(spec, dict):
        for k, v in spec.items():
            if k == "x" and isinstance(v, (int, float)) and 0 <= v <= 1:
                out.append(float(v))
            else:
                out.extend(_spec_x(v))
    elif isinstance(spec, list):
        for v in spec:
            out.extend(_spec_x(v))
    return out


def spec_centre(spec: Any) -> float | None:
    """Centre of the items a scene spec places: the middle of their x range, or a split's highlighted side."""
    if isinstance(spec, dict) and spec.get("hi") in ("a", "b"):
        return 0.27 if spec["hi"] == "a" else 0.73
    xs = _spec_x(spec)
    if not xs:
        return None
    return round((min(xs) + max(xs)) / 2, 4)


def frame_centre(frame: np.ndarray) -> float:
    """Centre (0..1) of what is drawn on a frame: columns that differ from the frame's border colour."""
    g = frame.astype(np.int16)
    border = np.concatenate([g[0], g[-1], g[:, 0], g[:, -1]])
    bg = np.median(border, axis=0)
    diff = np.abs(g - bg).sum(axis=2) > 60
    cols = np.where(diff.mean(axis=0) > 0.01)[0]
    if len(cols) == 0:
        return 0.5
    return round(float((cols[0] + cols[-1]) / 2 / frame.shape[1]), 4)


def grab(src: Path, t: float, width: int = 480) -> np.ndarray | None:
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", f"{max(0.0, t):.3f}", "-i", str(src), "-frames:v", "1", "-vf", f"scale={width}:-2", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True,
        check=False,
        timeout=120,
    )
    if r.returncode != 0 or not r.stdout:
        return None
    n = len(r.stdout) // 3
    h = n // width
    if h <= 0:
        return None
    return np.frombuffer(r.stdout[: width * h * 3], dtype=np.uint8).reshape(h, width, 3)


def action_keys(src: Path, scenes: list[dict[str, Any]], t0: float, t1: float) -> list[tuple[float, float]]:
    """(start on the Short's clock, centre) for each scene inside the Short: the scene spec's items when it places them,
    else what is drawn on the scene's middle frame."""
    keys: list[tuple[float, float]] = []
    for sc in sorted(scenes, key=lambda s: float(s.get("t0", 0))):
        a, b = float(sc.get("t0", 0)), float(sc.get("t1", 0))
        if b <= t0 or a >= t1:
            continue
        c = sc.get("x")
        c = float(c) if isinstance(c, (int, float)) and 0 <= c <= 1 else spec_centre(sc.get("spec"))
        if c is None:
            f = grab(src, (max(a, t0) + min(b, t1)) / 2)
            c = frame_centre(f) if f is not None else 0.5
        keys.append((round(max(0.0, a - t0), 3), float(c)))
    if keys and keys[0][0] > 0:
        keys[0] = (0.0, keys[0][1])
    return keys
