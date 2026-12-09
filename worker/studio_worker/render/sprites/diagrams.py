"""Diagram sprites: arrow, timeline and a bar chart with values (all hand-drawn, palette only)."""

from __future__ import annotations

import math
import random
import re
from typing import Sequence

from PIL import Image

from ..canvas import BLUE, GREY, INK, RED, Pen, canvas, done

Col = tuple[int, int, int]


def arrow(rng: random.Random, length: float = 360, bend: float = 40, col: Col = INK, label: str | None = None) -> Image.Image:
    """A curved arrow pointing right (the engine rotates it); bend = bulge of the curve in px."""
    h = 120 + abs(bend) * 2
    im = canvas(length + 40, h)
    p = Pen(im, rng)
    y = h / 2
    pts = []
    for i in range(21):
        t = i / 20
        pts.append((20 + t * length, y - bend * math.sin(math.pi * t)))
    p.line(pts, 9, col, j=1.0)
    (x1, y1), (x0, y0) = pts[-1], pts[-3]
    a = math.atan2(y1 - y0, x1 - x0)
    for da in (2.6, -2.6):
        p.line([(x1, y1), (x1 + 40 * math.cos(a + da), y1 + 40 * math.sin(a + da))], 9, col, j=0.8)
    if label:
        p.text(20 + length / 2, y - bend - 30, label, "hand", 40, length * 0.9, col)
    return done(im)


def timeline(rng: random.Random, points: Sequence[tuple[str, str]], width: float = 1600, accent: Col = RED) -> Image.Image:
    """Dates on a line with labels, alternating above and below so they never collide."""
    n = max(1, len(points))
    im = canvas(width, 460)
    p = Pen(im, rng)
    y = 230
    p.line([(30, y), (width - 30, y)], 9)
    margin = min(200.0, width * 0.12)
    step = (width - 2 * margin) / max(1, n - 1) if n > 1 else 0
    slot = min(2 * margin - 20, step * 1.6 if n > 1 else width - 2 * margin)
    for i, (date, label) in enumerate(points):
        x = margin + i * step if n > 1 else width / 2
        p.circle(x, y, 16, 6, INK, accent if i == n - 1 else BLUE)
        up = i % 2 == 0
        p.text(x, y - 60 if up else y + 60, date, "marker", 52, slot, accent if i == n - 1 else INK, maxh=60)
        p.text(x, y - 125 if up else y + 125, label, "hand", 40, slot, INK, maxh=56)
    return done(im)


def _num(v: str) -> float:
    m = re.search(r"-?\d+(?:[.,]\d+)?", v or "")
    return float(m.group(0).replace(",", "")) if m else 0.0


def bar_chart(rng: random.Random, values: Sequence[tuple[str, str]], width: float = 1100, height: float = 620, accent: Col = RED) -> Image.Image:
    """Bars for (label, value text) pairs; the biggest bar is red, the rest blue; value text on top, label below."""
    vals = list(values)[:6] or [("", "1")]
    nums = [max(0.0, _num(v)) for _, v in vals]
    top = max(nums) or 1.0
    im = canvas(width, height)
    p = Pen(im, rng)
    base = height - 90
    p.line([(30, base), (width - 30, base)], 8)
    n = len(vals)
    slot = (width - 80) / n
    big = nums.index(max(nums))
    for i, ((label, value), v) in enumerate(zip(vals, nums)):
        x = 40 + i * slot + slot * 0.18
        h = max(8, (base - 110) * v / top)
        p.rect(x, base - h, x + slot * 0.64, base - 2, 6, INK, accent if i == big else BLUE)
        p.text(x + slot * 0.32, base - h - 36, value, "marker", 50, slot * 0.95, accent if i == big else INK, maxh=56)
        p.text(x + slot * 0.32, base + 45, label, "hand", 38, slot * 0.95, INK, maxh=54)
    return done(im)


