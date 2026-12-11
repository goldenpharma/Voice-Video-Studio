"""Test photos made at test time (deterministic): a sharp, detailed scene and the same scene blurred."""

from __future__ import annotations

import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

PAPER = (250, 249, 246)


def detailed(width: int = 2600, height: int = 1700, seed: int = 7, background: tuple[int, int, int] = (236, 232, 224)) -> Image.Image:
    """Lots of hard edges: boxes, lines and small text-like marks."""
    rnd = random.Random(seed)
    im = Image.new("RGB", (width, height), background)
    d = ImageDraw.Draw(im)
    for _ in range(900):
        x, y = rnd.randrange(width), rnd.randrange(height)
        w, h = rnd.randrange(4, 60), rnd.randrange(3, 30)
        c = tuple(rnd.randrange(0, 200) for _ in range(3))
        if rnd.random() < 0.5:
            d.rectangle([x, y, x + w, y + h], outline=c, width=2)
        else:
            d.line([x, y, x + w * 3, y + h], fill=c, width=2)
    return im


def blurred(width: int = 2600, height: int = 1700) -> Image.Image:
    """The same kind of scene, out of focus. A mid-dark scene: the skill's recipe (Pillow leaves the 1-px edge
    unfiltered) adds roughly (edge brightness)² × 0.56% to the number, so a light-edged blur would still read high."""
    return detailed(width, height, background=(70, 66, 60)).filter(ImageFilter.GaussianBlur(9))


def phone_on_paper(width: int = 1400, height: int = 1000) -> Image.Image:
    """A dark phone shape with a screen on a plain light background (for the cut-out)."""
    im = Image.new("RGB", (width, height), PAPER)
    d = ImageDraw.Draw(im)
    x0, y0, x1, y1 = width * 0.38, height * 0.15, width * 0.62, height * 0.85
    d.rounded_rectangle([x0, y0, x1, y1], radius=int(width * 0.03), fill=(30, 30, 34))
    d.rectangle([x0 + 20, y0 + 60, x1 - 20, y1 - 140], fill=(40, 92, 160))
    d.ellipse([(x0 + x1) / 2 - 30, y1 - 110, (x0 + x1) / 2 + 30, y1 - 50], fill=(150, 150, 152))
    return im


def save(im: Image.Image, path: Path, exif_gps: bool = False, fmt: str = "JPEG") -> Path:
    if exif_gps:
        exif = Image.Exif()
        exif[0x010F] = "PhoneMaker"  # Make
        exif[0x9286] = "secret note"  # UserComment
        gps = {1: "N", 2: (12.0, 58.0, 1.0), 3: "E", 4: (77.0, 35.0, 2.0)}
        exif[0x8825] = gps
        im.save(path, fmt, exif=exif.tobytes(), quality=92)
    else:
        im.save(path, fmt, quality=92) if fmt == "JPEG" else im.save(path, fmt)
    return path


def jpeg_bytes(im: Image.Image, tmp: Path, name: str = "x.jpg", **kw) -> bytes:
    return save(im, tmp / name, **kw).read_bytes()


def product_on_white(width: int = 1500, height: int = 2400) -> Image.Image:
    """A crisp studio product shot on plain white (like Wikimedia's 'Game-Boy-Original', 1,500 × 2,400): a shaded
    handheld with a screen, buttons and small print, drawn at 2× and scaled down, with a little sensor noise."""
    import numpy as np

    s = 2
    im = Image.new("RGB", (width * s, height * s), (255, 255, 255))
    d = ImageDraw.Draw(im)
    x0, y0, x1, y1 = int(width * s * 0.2), int(height * s * 0.18), int(width * s * 0.8), int(height * s * 0.82)
    for k in range(y0, y1, 4):  # soft vertical shading of the body
        g = int(205 - 25 * (k - y0) / (y1 - y0))
        d.rectangle([x0, k, x1, k + 4], fill=(g, g, g - 6))
    d.rounded_rectangle([x0, y0, x1, y1], radius=60 * s, outline=(150, 150, 150), width=3 * s)
    mid = y0 + (y1 - y0) // 2
    d.rectangle([x0 + 120 * s, y0 + 120 * s, x1 - 120 * s, mid - 60 * s], fill=(70, 72, 80))
    d.rectangle([x0 + 180 * s, y0 + 180 * s, x1 - 180 * s, mid - 120 * s], fill=(150, 160, 110))
    cx, cy = x0 + 250 * s, y1 - 500 * s
    d.rectangle([cx - 90 * s, cy - 28 * s, cx + 90 * s, cy + 28 * s], fill=(40, 40, 40))
    d.rectangle([cx - 28 * s, cy - 90 * s, cx + 28 * s, cy + 90 * s], fill=(40, 40, 40))
    for bx, dy in ((x1 - 330 * s, 40 * s), (x1 - 170 * s, -40 * s)):
        d.ellipse([bx - 55 * s, cy - 55 * s + dy, bx + 55 * s, cy + 55 * s + dy], fill=(140, 30, 70))
    for i in range(6):
        d.line([x1 - 300 * s + i * 40 * s, y1 - 200 * s, x1 - 250 * s + i * 40 * s, y1 - 120 * s], fill=(120, 120, 120), width=8 * s)
    d.text((x0 + 200 * s, y0 + 60 * s), "GAME CONSOLE", fill=(30, 30, 120))
    im = im.resize((width, height), Image.LANCZOS)
    arr = np.asarray(im).astype(float) + np.random.default_rng(1).normal(0, 0.8, (height, width, 3))
    return Image.fromarray(np.clip(arr, 0, 255).astype("uint8"))
