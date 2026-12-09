"""The 20 object sprites (shared/scene-schema/doodle.json "sprites"). One function each: (rng, label, accent) → RGBA.

Drawn at ×2 with wobbly lines and downsampled. Labels are always auto-shrunk to fit inside their shape.
"""

from __future__ import annotations

import math
import random

from PIL import Image

from ..canvas import BLUE, GREY, INK, PAPER, RED, TINT_BLUE, TINT_GREY, TINT_RED, WHITE, Pen, canvas, done

Col = tuple[int, int, int]


def _pen(w: float, h: float, rng: random.Random) -> tuple[Image.Image, Pen]:
    im = canvas(w, h)
    return im, Pen(im, rng)


def calendar(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(340, 340, rng)
    p.rect(30, 50, 310, 320, 8, INK, WHITE)
    p.rect(30, 50, 310, 115, 8, INK, accent)
    for x in (95, 245):
        p.line([(x, 25), (x, 75)], 10, INK)
    for r in range(3):
        for c in range(5):
            if label is None or r < 2:
                p.dots([(70 + c * 50, 150 + r * 50)], 7, GREY)
    if label:
        p.text(170, 255, label, "marker", 92, 250, INK, maxh=110)
    return done(im)


def gravestone(rng: random.Random, label: str | None = None, accent: Col = INK) -> Image.Image:
    im, p = _pen(320, 380, rng)
    pts = [(40, 360), (40, 150)] + [(160 + 120 * math.cos(math.radians(a)), 150 + 120 * math.sin(math.radians(a))) for a in range(180, 361, 15)] + [(280, 360)]
    p.poly(pts, 8, INK, TINT_GREY)
    p.line([(15, 362), (305, 362)], 8, INK)
    p.text(160, 120, "R.I.P.", "marker", 46, 180, GREY)
    if label:
        p.text(160, 235, label, "marker", 70, 200, accent, maxh=90)
    return done(im)


def trophy(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(340, 360, rng)
    cup = [(80, 40), (260, 40), (250, 120), (215, 175), (170, 195), (125, 175), (90, 120)]
    p.poly(cup, 8, INK, TINT_RED)
    p.arc(80, 95, 42, 90, 270, 8)
    p.arc(260, 95, 42, -90, 90, 8)
    p.line([(170, 195), (170, 260)], 12, INK)
    p.rect(105, 260, 235, 320, 8, INK, accent)
    if label:
        p.text(170, 291, label, "plain", 34, 115, WHITE, maxh=48)
    return done(im)


def bars(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(360, 320, rng)
    p.line([(30, 290), (330, 290)], 8)
    p.line([(30, 290), (30, 30)], 8)
    for i, h in enumerate((80, 140, 200)):
        x = 70 + i * 85
        p.rect(x, 290 - h, x + 55, 288, 6, INK, accent if i == 2 else BLUE)
    if label:
        p.text(200, 40, label, "marker", 44, 260, INK)
    return done(im)


def moneybag(rng: random.Random, label: str | None = None, accent: Col = INK) -> Image.Image:
    im, p = _pen(340, 380, rng)
    p.poly([(140, 95), (200, 95), (215, 60), (125, 60)], 7, INK, TINT_GREY)
    body = [(170 + 140 * math.cos(math.radians(a)), 245 + 125 * math.sin(math.radians(a))) for a in range(0, 360, 12)]
    p.poly(body, 8, INK, TINT_GREY)
    p.line([(120, 100), (220, 100)], 9, INK)
    p.text(170, 250, label or "$", "marker", 110 if not label else 84, 210, accent, maxh=150)
    return done(im)


def tag(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(380, 220, rng)
    p.poly([(20, 110), (90, 30), (360, 30), (360, 190), (90, 190)], 8, INK, WHITE)
    p.circle(85, 110, 14, 6)
    p.text(225, 110, label or "SALE", "marker", 80, 240, accent, maxh=130)
    return done(im)


def sign(rng: random.Random, label: str | None = None, accent: Col = INK) -> Image.Image:
    im, p = _pen(400, 400, rng)
    p.line([(200, 190), (200, 390)], 14)
    p.rect(20, 30, 380, 200, 8, INK, WHITE)
    p.text(200, 115, label or "CLOSED", "marker", 84, 320, accent, maxh=140)
    return done(im)


def bubble(rng: random.Random, label: str | None = None, accent: Col = INK) -> Image.Image:
    im, p = _pen(420, 300, rng)
    p.round_rect(20, 20, 400, 210, 40, 8, INK, WHITE)
    p.poly([(110, 205), (90, 285), (170, 208)], 8, INK, WHITE)
    p.line([(112, 207), (168, 207)], 10, WHITE, j=0)
    if label:
        p.text(210, 115, label, "hand", 70, 340, accent, maxh=160)
    return done(im)


def xmark(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(300, 300, rng)
    p.line([(50, 50), (250, 250)], 26, accent, j=3)
    p.line([(250, 50), (50, 250)], 26, accent, j=3)
    return done(im)


def check(rng: random.Random, label: str | None = None, accent: Col = BLUE) -> Image.Image:
    im, p = _pen(300, 300, rng)
    p.line([(45, 160), (120, 240), (260, 60)], 26, accent, j=3)
    return done(im)


def tower(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(320, 420, rng)
    p.line([(160, 70), (90, 400)], 8)
    p.line([(160, 70), (230, 400)], 8)
    for k in range(5):
        y0 = 130 + k * 55
        y1 = y0 + 55
        xl0, xr0 = 160 - (y0 - 70) * 70 / 330, 160 + (y0 - 70) * 70 / 330
        xl1, xr1 = 160 - (y1 - 70) * 70 / 330, 160 + (y1 - 70) * 70 / 330
        p.line([(xl0, y0), (xr1, y1)], 5, GREY)
        p.line([(xr0, y0), (xl1, y1)], 5, GREY)
    p.circle(160, 65, 14, 7, INK, accent)
    for r in (45, 80, 115):
        p.arc(160, 65, r, -150, -30, 7, accent)
    return done(im)


def phone(rng: random.Random, label: str | None = None, accent: Col = BLUE) -> Image.Image:
    im, p = _pen(240, 440, rng)
    p.round_rect(30, 30, 210, 420, 30, 8, INK, INK)
    p.rect(55, 70, 185, 200, 6, INK, TINT_BLUE)
    if label:
        p.text(120, 135, label, "plain", 34, 115, INK, maxh=110)
    for r in range(4):
        for c in range(3):
            p.round_rect(60 + c * 42, 230 + r * 42, 92 + c * 42, 258 + r * 42, 8, 4, GREY, TINT_GREY)
    return done(im)


def store(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(440, 380, rng)
    p.rect(40, 130, 400, 360, 8, INK, WHITE)
    for i in range(6):
        x = 30 + i * 63.3
        p.poly([(x, 95), (x + 63.3, 95), (x + 63.3, 150), (x, 150)], 6, INK, accent if i % 2 == 0 else WHITE)
    p.rect(30, 30, 410, 95, 8, INK, WHITE)
    p.text(220, 62, label or "STORE", "marker", 54, 350, INK, maxh=56)
    p.rect(80, 200, 200, 300, 6, INK, TINT_BLUE)
    p.rect(260, 200, 350, 360, 6, INK, TINT_GREY)
    return done(im)


def globe(rng: random.Random, label: str | None = None, accent: Col = BLUE) -> Image.Image:
    im, p = _pen(340, 340, rng)
    p.circle(170, 170, 140, 8, INK, TINT_BLUE)
    for k in (-1, 0, 1):
        p.line([(30, 170 + k * 70), (310, 170 + k * 70)], 5, accent)
    for rx in (50, 100):
        pts = [(170 + rx * math.cos(math.radians(a)), 170 + 140 * math.sin(math.radians(a))) for a in range(0, 361, 15)]
        p.line(pts, 5, accent)
    p.line([(170, 30), (170, 310)], 5, accent)
    return done(im)


def clock(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(320, 320, rng)
    p.circle(160, 160, 135, 9, INK, WHITE)
    for k in range(12):
        a = math.radians(k * 30)
        p.line([(160 + 112 * math.cos(a), 160 + 112 * math.sin(a)), (160 + 125 * math.cos(a), 160 + 125 * math.sin(a))], 5)
    p.line([(160, 160), (160, 70)], 10)
    p.line([(160, 160), (225, 190)], 8, accent)
    p.dots([(160, 160)], 10)
    return done(im)


def document(rng: random.Random, label: str | None = None, accent: Col = INK) -> Image.Image:
    im, p = _pen(300, 380, rng)
    p.poly([(40, 25), (210, 25), (265, 80), (265, 360), (40, 360)], 8, INK, WHITE)
    p.line([(210, 25), (210, 80), (265, 80)], 6)
    if label:
        p.text(150, 110, label, "marker", 52, 190, accent, maxh=70)
    for k in range(5):
        p.line([(75, 170 + k * 38), (230 - (k % 2) * 40, 170 + k * 38)], 5, GREY)
    return done(im)


def gear(rng: random.Random, label: str | None = None, accent: Col = GREY) -> Image.Image:
    im, p = _pen(340, 340, rng)
    pts = []
    for k in range(10):
        for a, r in ((k * 36 - 8, 150), (k * 36 + 8, 150), (k * 36 + 12, 118), (k * 36 + 28, 118)):
            pts.append((170 + r * math.cos(math.radians(a)), 170 + r * math.sin(math.radians(a))))
    p.poly(pts, 8, INK, TINT_GREY)
    p.circle(170, 170, 45, 8, INK, PAPER)
    return done(im)


def lightbulb(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(300, 400, rng)
    bulb = [(150 + 105 * math.cos(math.radians(a)), 150 + 105 * math.sin(math.radians(a))) for a in range(135, 406, 15)]
    p.poly(bulb + [(190, 268), (110, 268)], 8, INK, WHITE)
    p.rect(108, 268, 192, 330, 7, INK, GREY)
    p.line([(115, 290), (185, 290)], 5)
    p.line([(115, 310), (185, 310)], 5)
    p.line([(125, 150), (150, 190), (175, 150)], 6, accent)
    for a in (-60, -90, -120):
        x, y = math.cos(math.radians(a)), math.sin(math.radians(a))
        p.line([(150 + 125 * x, 150 + 125 * y), (150 + 145 * x, 150 + 145 * y)], 7, accent)
    return done(im)


def battery(rng: random.Random, label: str | None = None, accent: Col = RED) -> Image.Image:
    im, p = _pen(400, 220, rng)
    p.round_rect(20, 40, 340, 180, 18, 9, INK, WHITE)
    p.rect(340, 85, 375, 135, 8, INK, INK)
    p.rect(40, 60, 110, 160, 0.1, accent, accent, j=0.5)
    if label:
        p.text(225, 110, label, "marker", 64, 200, INK, maxh=100)
    return done(im)


def signal(rng: random.Random, label: str | None = None, accent: Col = BLUE) -> Image.Image:
    im, p = _pen(320, 300, rng)
    for i in range(4):
        h = 50 + i * 60
        x = 40 + i * 70
        p.rect(x, 280 - h, x + 45, 280, 7, INK, accent if i < 3 else WHITE)
    return done(im)


OBJECTS = {
    "calendar": calendar,
    "gravestone": gravestone,
    "trophy": trophy,
    "bars": bars,
    "moneybag": moneybag,
    "tag": tag,
    "sign": sign,
    "bubble": bubble,
    "xmark": xmark,
    "check": check,
    "tower": tower,
    "phone": phone,
    "store": store,
    "globe": globe,
    "clock": clock,
    "document": document,
    "gear": gear,
    "lightbulb": lightbulb,
    "battery": battery,
    "signal": signal,
}
