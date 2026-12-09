"""Animation helpers for the doodle engine (owner's mobile-failure skill, section 4):

- pop: 0.32 s scale-in with a back-out overshoot (c1 = 1.9), alpha in over 0.12 s;
- fade: alpha in over 0.25 s;
- draw: the item reveals itself left to right with a soft edge, finishing by ~65% of the scene;
- bob: a slow float (0.6 Hz);
- sway: perspective warp — one edge recedes by 0.16·|sin θ|·h/2 and the item darkens by 0.18·|sin θ|;
- push-in: the whole frame zooms 3% over each scene, about a point a little below the centre.

Frames are float32 RGB 0–255 arrays; layers are (rgb float32 H×W×3, alpha float32 H×W in 0–1).
"""

from __future__ import annotations

import math

import cv2
import numpy as np
from PIL import Image

from .timeline import H, W

POP_SECONDS = 0.32
POP_ALPHA_SECONDS = 0.12
FADE_SECONDS = 0.25
DRAW_SHARE = 0.65  # draw-on finishes by ~60–70% of the scene
BOB_HZ = 0.6
SWAY_PERIOD = 6.0
SWAY_RECEDE = 0.16
SWAY_SHADE = 0.18
PUSH_IN = 0.03
PUSH_CENTRE = (W / 2, H / 2 + 40)

Layer = tuple[np.ndarray, np.ndarray]


def clamp(t: float) -> float:
    return 0.0 if t < 0 else 1.0 if t > 1 else t


def ease_out(t: float) -> float:
    return 1 - (1 - clamp(t)) ** 3


def ease_pop(p: float, c1: float = 1.9) -> float:
    """Back-out overshoot: rises past 1 then settles at exactly 1."""
    if p >= 1:
        return 1.0
    if p <= 0:
        return 0.0
    c3 = c1 + 1
    return 1 + c3 * (p - 1) ** 3 + c1 * (p - 1) ** 2


def to_layer(im: Image.Image) -> Layer:
    a = np.asarray(im.convert("RGBA"), dtype=np.float32)
    return np.ascontiguousarray(a[:, :, :3]), np.ascontiguousarray(a[:, :, 3] / 255.0)


def scale_layer(layer: Layer, s: float) -> Layer:
    rgb, a = layer
    if abs(s - 1.0) < 1e-3:
        return layer
    h, w = a.shape
    nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s))
    )
    interp = cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR
    return cv2.resize(rgb, (nw, nh), interpolation=interp), cv2.resize(a, (nw, nh), interpolation=interp)


def persp(layer: Layer, theta_deg: float) -> Layer:
    """Gentle 3-D sway: the side turning away recedes and the item darkens slightly."""
    rgb, a = layer
    s = math.sin(math.radians(theta_deg))
    if abs(s) < 1e-3:
        return layer
    h, w = a.shape
    d = SWAY_RECEDE * abs(s) * h / 2
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    if s > 0:  # right edge recedes
        dst = np.float32([[0, 0], [w, d], [w, h - d], [0, h]])
    else:
        dst = np.float32([[0, d], [w, 0], [w, h], [0, h - d]])
    m = cv2.getPerspectiveTransform(src, dst)
    rgb2 = cv2.warpPerspective(rgb, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0))
    a2 = cv2.warpPerspective(a, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    return rgb2 * (1 - SWAY_SHADE * abs(s)), a2


def reveal(layer: Layer, prog: float, soft: int = 24) -> Layer:
    """Draw-on for a finished image: wipes in from the left with a soft edge."""
    if prog >= 1:
        return layer
    rgb, a = layer
    h, w = a.shape
    edge = prog * (w + soft)
    x = np.arange(w, dtype=np.float32)
    ramp = np.clip((edge - x) / soft, 0, 1)
    return rgb, a * ramp[None, :]


def blend(frame: np.ndarray, layer: Layer, cx: float, cy: float, alpha: float = 1.0) -> None:
    """Composites a layer centred on (cx, cy) into the frame in place (clipped at the frame edges)."""
    if alpha <= 0:
        return
    rgb, a = layer
    h, w = a.shape
    x0, y0 = int(round(cx - w / 2)), int(round(cy - h / 2))
    fx0, fy0 = max(0, x0), max(0, y0)
    fx1, fy1 = min(frame.shape[1], x0 + w), min(frame.shape[0], y0 + h)
    if fx1 <= fx0 or fy1 <= fy0:
        return
    lx0, ly0 = fx0 - x0, fy0 - y0
    sub_a = a[ly0 : ly0 + (fy1 - fy0), lx0 : lx0 + (fx1 - fx0)]
    if alpha < 1:
        sub_a = sub_a * alpha
    sub_a = sub_a[:, :, None]
    region = frame[fy0:fy1, fx0:fx1]
    region *= 1 - sub_a
    region += rgb[ly0 : ly0 + (fy1 - fy0), lx0 : lx0 + (fx1 - fx0)] * sub_a


def blend_at(frame: np.ndarray, layer: Layer, x: int, y: int) -> None:
    """Composites a layer with its top-left corner at (x, y)."""
    h, w = layer[1].shape
    blend(frame, layer, x + w / 2, y + h / 2)


def push_in(frame: np.ndarray, ts: float, dur: float, amount: float = PUSH_IN, paper: tuple[int, int, int] = (250, 249, 246)) -> np.ndarray:
    """Slow zoom over the scene (1 → 1 + amount) about a point a little below the centre."""
    z = 1 + amount * clamp(ts / max(dur, 0.1))
    if z <= 1.0005:
        return frame
    m = cv2.getRotationMatrix2D(PUSH_CENTRE, 0, z)
    return cv2.warpAffine(frame, m, (frame.shape[1], frame.shape[0]), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def item_state(anim: str, lt: float, draw_seconds: float) -> tuple[float, float, float]:
    """(scale, alpha, draw progress) for an item `lt` seconds after its delay."""
    if lt < 0:
        return 0.0, 0.0, 0.0
    if anim == "pop":
        return ease_pop(lt / POP_SECONDS), clamp(lt / POP_ALPHA_SECONDS), 1.0
    if anim == "draw":
        return 1.0, clamp(lt / 0.08), ease_out(lt / max(0.2, draw_seconds))
    return 1.0, clamp(lt / FADE_SECONDS), 1.0


def bob_offset(lt: float, amp: float) -> float:
    return amp * math.sin(2 * math.pi * BOB_HZ * lt) if amp else 0.0


def sway_angle(lt: float, amp: float, period: float = SWAY_PERIOD) -> float:
    return amp * math.sin(2 * math.pi * lt / period) if amp else 0.0
