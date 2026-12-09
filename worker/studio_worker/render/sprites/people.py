"""Characters for the doodle look, in the project's style (Phase 7 `character_style`):

- stick: stick figure with an open-circle head (one available style, not a requirement);
- round_head: a round-head character with a name tag (for a named role in the story);
- crowd: a row of round-head people with coloured shirts (palette only) and varied hair.
There is no rule about people, faces or animals (rule 1 removed by the owner); these simple styles are a look choice.
"""

from __future__ import annotations

import math
import random

from PIL import Image

from ..canvas import BLUE, GREY, INK, RED, TINT_BLUE, WHITE, Pen, canvas, done

Col = tuple[int, int, int]


def _stick(p: Pen, x: float, y: float, scale: float = 1.0, col: Col = INK, arms: tuple[float, float] = (-0.8, 0.8), legs: tuple[float, float] = (-0.5, 0.5)) -> None:
    r = 42 * scale
    w = max(4, 7 * scale)
    p.circle(x, y, r, w, col)
    hip = (x, y + r + 150 * scale)
    p.line([(x, y + r), hip], w, col)
    p.line([(x + arms[0] * 110 * scale, y + r + 95 * scale), (x, y + r + 40 * scale), (x + arms[1] * 110 * scale, y + r + 95 * scale)], w, col)
    p.line([(x + legs[0] * 95 * scale, hip[1] + 130 * scale), hip, (x + legs[1] * 95 * scale, hip[1] + 130 * scale)], w, col)


def stick(rng: random.Random, label: str | None = None, accent: Col = INK) -> Image.Image:
    im = canvas(300, 440)
    p = Pen(im, rng)
    arms = (rng.uniform(-1.0, -0.5), rng.uniform(0.5, 1.0))
    _stick(p, 150, 60, 1.0, INK, arms)
    if label:
        p.text(150, 420, label, "hand", 44, 280, accent)
    return done(im)


def _round_head(p: Pen, x: float, y: float, scale: float, shirt: Col, hair: Col, hair_kind: int) -> None:
    r = 46 * scale
    w = max(3, 6 * scale)
    body = [(x - 70 * scale, y + 260 * scale), (x - 62 * scale, y + 90 * scale), (x, y + 70 * scale), (x + 62 * scale, y + 90 * scale), (x + 70 * scale, y + 260 * scale)]
    p.poly(body, w, INK, shirt)
    p.circle(x, y, r, w, INK, WHITE)
    if hair_kind == 0:
        p.arc(x, y, r, 190, 350, w * 2.2, hair)
    elif hair_kind == 1:
        pts = [(x + r * math.cos(math.radians(a)), y + r * math.sin(math.radians(a))) for a in range(180, 361, 20)]
        p.poly(pts + [(x + r, y - 4 * scale), (x - r, y - 4 * scale)], w, hair, hair)
    else:
        p.dots([(x + r * 0.9 * math.cos(math.radians(a)), y - r * 0.95 + r * 0.25 * math.sin(math.radians(a * 3))) for a in range(200, 341, 28)], 13 * scale, hair)


def round_head(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im = canvas(320, 470)
    p = Pen(im, rng)
    _round_head(p, 160, 80, 1.15, BLUE, INK, rng.randrange(3))
    if label:
        p.round_rect(70, 230, 250, 300, 10, 5, INK, WHITE)
        p.text(160, 265, label, "plain", 34, 160, accent, maxh=50)
    return done(im)


def crowd(rng: random.Random, label: str | None = None, accent: Col = RED, count: int = 7) -> Image.Image:
    im = canvas(900, 360)
    p = Pen(im, rng)
    shirts = [RED, BLUE, GREY, INK, TINT_BLUE]
    hairs = [INK, GREY]
    n = max(3, min(9, count))
    order = list(range(n))
    rng.shuffle(order)
    for k in order:
        x = 70 + k * (760 / max(1, n - 1))
        y = 70 + (k % 2) * 30
        _round_head(p, x, y, 0.75 + 0.1 * (k % 3) / 2, shirts[(k + rng.randrange(5)) % len(shirts)], hairs[rng.randrange(len(hairs))], rng.randrange(3))
    if label:
        p.text(450, 335, label, "hand", 44, 820, INK)
    return done(im)


PEOPLE = {"stick": stick, "round_head": round_head, "crowd": crowd}
