"""Hand-drawn drawing kit for the doodle engine (Phase 9), after the owner's mobile-failure skill.

Everything is drawn ×2 supersampled on a transparent RGBA canvas with jittered ("wobbly") polylines, then downsampled
with LANCZOS. That wobble is the whole style. Randomness comes from a `random.Random` seeded per scene id, so the same
scene always looks the same. Text is always auto-shrunk to fit its shape; text with "&" uses the hand font ~15% larger.

Palette (rule 17): paper (250,249,246), ink (24,24,28), one red accent (208,63,45), blue (40,92,160), grey (150,150,152).
Fonts (open licences): Permanent Marker (marker), Patrick Hand (hand) bundled in worker/assets/fonts; Inter (plain) and
DejaVu Sans Mono (mono) from the worker image (fonts-inter, fonts-dejavu-core).
"""

from __future__ import annotations

import math
import os
import random
from functools import lru_cache
from pathlib import Path
from typing import Iterable, Sequence

from PIL import Image, ImageDraw, ImageFont

S = 2  # supersampling factor
PAPER = (250, 249, 246)
INK = (24, 24, 28)
RED = (208, 63, 45)
BLUE = (40, 92, 160)
GREY = (150, 150, 152)
WHITE = (255, 255, 255)
# Light tints of the palette colours, for fills (rule 17 keeps the look to the five colours and their tints).
TINT_BLUE = (205, 222, 240)
TINT_GREY = (226, 226, 228)
TINT_RED = (240, 205, 198)
PALETTE = {"paper": PAPER, "ink": INK, "red": RED, "blue": BLUE, "grey": GREY}
EMPHASIS = {"ink": INK, "red": RED, "blue": BLUE}

Pt = tuple[float, float]


def assets_dir() -> Path:
    """worker/assets (fonts, sound effects). On Modal it is copied next to the code (WORKER_ASSETS_DIR)."""
    env = os.environ.get("WORKER_ASSETS_DIR")
    return Path(env) if env else Path(__file__).resolve().parents[2] / "assets"


FONT_FILES = {
    "marker": ("PermanentMarker-Regular.ttf",),
    "hand": ("PatrickHand-Regular.ttf",),
    "plain": ("Inter-Bold.otf", "Inter-Bold.ttf", "DejaVuSans-Bold.ttf"),
    "plain_regular": ("Inter-Regular.otf", "Inter-Regular.ttf", "DejaVuSans.ttf"),
    "mono": ("DejaVuSansMono.ttf",),
    "mono_bold": ("DejaVuSansMono-Bold.ttf", "DejaVuSansMono.ttf"),
    "barlow": ("BarlowCondensed-SemiBold.ttf", "Inter-Bold.otf", "DejaVuSans-Bold.ttf"),
    "barlow_bold": ("BarlowCondensed-Bold.ttf", "Inter-Bold.otf", "DejaVuSans-Bold.ttf"),
}
SYSTEM_FONT_DIRS = ("/usr/share/fonts",)


@lru_cache(maxsize=16)
def font_path(name: str) -> str | None:
    files = FONT_FILES.get(name, FONT_FILES["plain"])
    local = assets_dir() / "fonts"
    for f in files:
        if (local / f).exists():
            return str(local / f)
    for d in SYSTEM_FONT_DIRS:
        root = Path(d)
        if not root.exists():
            continue
        for f in files:
            hit = next(iter(root.rglob(f)), None)
            if hit:
                return str(hit)
    hit = next(iter(Path("/usr/share/fonts").rglob("DejaVuSans-Bold.ttf")), None) if Path("/usr/share/fonts").exists() else None
    return str(hit) if hit else None


@lru_cache(maxsize=256)
def font(name: str, px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    p = font_path(name)
    return ImageFont.truetype(p, max(6, int(px))) if p else ImageFont.load_default(max(6, int(px)))


def text_width(txt: str, fname: str, px: int) -> float:
    f = font(fname, px)
    return float(f.getlength(txt)) if hasattr(f, "getlength") else float(len(txt) * px * 0.6)


def pick_font(txt: str, fname: str, size: int) -> tuple[str, int]:
    """Marker renders '&' badly: swap to the hand face, ~15% larger (owner's skill)."""
    if "&" in txt and fname == "marker":
        return "hand", int(round(size * 1.15))
    return fname, size


def fit_size(txt: str, fname: str, size: int, maxw: float, maxh: float | None = None, min_size: int = 10) -> int:
    """Largest size ≤ `size` at which the text fits `maxw` (and `maxh`) — shrinks in steps of 2 like the skill."""
    s = int(size)
    while s > min_size:
        f = font(fname, s)
        w = text_width(txt, fname, s)
        h = (f.getbbox(txt)[3] - f.getbbox(txt)[1]) if hasattr(f, "getbbox") and txt else s
        if w <= maxw and (maxh is None or h <= maxh):
            break
        s -= 2
    return max(min_size, s)


def wrap_fit(txt: str, fname: str, size: int, maxw: float, max_lines: int = 3, min_size: int = 14) -> tuple[list[str], int]:
    """Wraps into at most `max_lines` lines, shrinking until every line fits `maxw`."""
    words = txt.split()
    s = int(size)
    while True:
        lines: list[str] = []
        cur = ""
        for w in words:
            trial = (cur + " " + w).strip()
            if cur and text_width(trial, fname, s) > maxw:
                lines.append(cur)
                cur = w
            else:
                cur = trial
        if cur:
            lines.append(cur)
        if (len(lines) <= max_lines and all(text_width(l, fname, s) <= maxw for l in lines)) or s <= min_size:
            if len(lines) > max_lines:  # still too long at the smallest size: keep the first lines
                lines = lines[: max_lines - 1] + [" ".join(lines[max_lines - 1 :])]
            return lines, max(min_size, s)
        s -= 2


def canvas(w: float, h: float) -> Image.Image:
    return Image.new("RGBA", (max(1, int(round(w * S))), max(1, int(round(h * S)))), (0, 0, 0, 0))


def done(im: Image.Image) -> Image.Image:
    return im.resize((max(1, im.width // S), max(1, im.height // S)), Image.LANCZOS)


class Pen:
    """Draws on a ×S canvas in final-pixel coordinates, with wobble from a seeded random source."""

    def __init__(self, im: Image.Image, rng: random.Random) -> None:
        self.im = im
        self.d = ImageDraw.Draw(im)
        self.rng = rng

    def _jit(self, p: Pt, a: float) -> Pt:
        return (p[0] + self.rng.uniform(-a, a), p[1] + self.rng.uniform(-a, a))

    def _wobble(self, pts: Sequence[Pt], j: float, steps: int) -> list[tuple[float, float]]:
        out: list[tuple[float, float]] = []
        for i in range(len(pts) - 1):
            (x0, y0), (x1, y1) = pts[i], pts[i + 1]
            seg = math.hypot(x1 - x0, y1 - y0)
            n = max(1, min(steps, int(seg / 14) + 1))
            for k in range(n):
                f = k / n
                p = (x0 + (x1 - x0) * f, y0 + (y1 - y0) * f)
                out.append(self._jit(p, j) if (i or k) else p)
        out.append(pts[-1])
        return [(x * S, y * S) for x, y in out]

    def line(self, pts: Sequence[Pt], w: float = 7, col: tuple[int, int, int] = INK, j: float = 2.0, steps: int = 6) -> None:
        if len(pts) < 2:
            return
        ww = max(1, int(round(w * S)))
        path = self._wobble(pts, j, steps)
        self.d.line(path, fill=col + (255,), width=ww, joint="curve")
        r = ww / 2
        for x, y in (path[0], path[-1]):  # round caps
            self.d.ellipse((x - r, y - r, x + r, y + r), fill=col + (255,))

    def poly(self, pts: Sequence[Pt], w: float = 7, col: tuple[int, int, int] = INK, fill: tuple[int, int, int] | None = None, j: float = 2.0) -> None:
        closed = list(pts) + [pts[0]]
        if fill is not None:
            self.d.polygon([(x * S, y * S) for x, y in pts], fill=fill + (255,))
        self.line(closed, w, col, j)

    def rect(self, x0: float, y0: float, x1: float, y1: float, w: float = 7, col: tuple[int, int, int] = INK, fill: tuple[int, int, int] | None = None, j: float = 2.0) -> None:
        self.poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], w, col, fill, j)

    def round_rect(self, x0: float, y0: float, x1: float, y1: float, r: float, w: float = 7, col: tuple[int, int, int] = INK, fill: tuple[int, int, int] | None = None, j: float = 1.6) -> None:
        pts: list[Pt] = []
        for cx, cy, a0 in ((x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)):
            for k in range(7):
                a = math.radians(a0 + 15 * k)
                pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
        self.poly(pts, w, col, fill, j)

    def circle(self, cx: float, cy: float, r: float, w: float = 7, col: tuple[int, int, int] = INK, fill: tuple[int, int, int] | None = None, j: float = 1.6) -> None:
        n = max(18, int(r / 3))
        pts = [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]
        self.poly(pts, w, col, fill, j)

    def arc(self, cx: float, cy: float, r: float, a0: float, a1: float, w: float = 7, col: tuple[int, int, int] = INK, j: float = 1.4) -> None:
        n = max(6, int(abs(a1 - a0) / 8))
        pts = [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]
        self.line(pts, w, col, j)

    def text(self, cx: float, cy: float, txt: str, fname: str, size: int, maxw: float, col: tuple[int, int, int] = INK, maxh: float | None = None) -> int:
        """Centred text, auto-shrunk to fit `maxw` × `maxh`. Returns the size used."""
        fname, size = pick_font(txt, fname, size)
        s = fit_size(txt, fname, size, maxw, maxh)
        f = font(fname, s * S)
        self.d.text((cx * S, cy * S), txt, font=f, fill=col + (255,), anchor="mm")
        return s

    def dots(self, pts: Iterable[Pt], r: float, col: tuple[int, int, int] = INK) -> None:
        for x, y in pts:
            self.d.ellipse(((x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S), fill=col + (255,))


def text_layer(parts: str | Sequence[tuple[str, tuple[int, int, int]]], size: int = 90, fname: str = "marker", maxw: float = 1600, max_lines: int = 3, col: tuple[int, int, int] = INK) -> Image.Image:
    """A text item as an RGBA layer (final size). `parts` is plain text or [(text, colour), ...] on one line.
    Plain text wraps into up to `max_lines` lines and shrinks to fit `maxw`."""
    if isinstance(parts, str):
        fname, size = pick_font(parts, fname, size)
        lines, s = wrap_fit(parts, fname, size, maxw, max_lines)
        f = font(fname, s * S)
        asc, desc = f.getmetrics() if hasattr(f, "getmetrics") else (s * S, s * S // 4)
        lh = asc + desc
        width = max(text_width(l, fname, s * S) for l in lines) if lines else 1
        im = Image.new("RGBA", (int(width) + 8 * S, int(lh * len(lines)) + 8 * S), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        for i, l in enumerate(lines):
            d.text((im.width / 2, 4 * S + lh * i + lh / 2), l, font=f, fill=col + (255,), anchor="mm")
        return done(im)
    joined = "".join(t for t, _ in parts)
    fname, size = pick_font(joined, fname, size)
    s = fit_size(joined, fname, size, maxw)
    f = font(fname, s * S)
    asc, desc = f.getmetrics() if hasattr(f, "getmetrics") else (s * S, s * S // 4)
    width = text_width(joined, fname, s * S)
    im = Image.new("RGBA", (int(width) + 8 * S, asc + desc + 8 * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x = 4 * S
    for t, c in parts:
        d.text((x, 4 * S), t, font=f, fill=c + (255,))
        x += text_width(t, fname, s * S)
    return done(im)
