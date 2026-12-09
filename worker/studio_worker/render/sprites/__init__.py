"""Sprite registry: 20 objects + characters (stick, round_head, crowd) + diagrams (arrow, timeline, bars)."""

from __future__ import annotations

import random

from PIL import Image

from ..canvas import EMPHASIS, INK, RED
from .diagrams import arrow, bar_chart, timeline
from .objects import OBJECTS
from .people import PEOPLE

SPRITE_NAMES = list(OBJECTS)


def make(name: str, rng: random.Random, label: str | None = None, emphasis: str | None = None) -> Image.Image:
    """An object sprite by name (an unknown name draws a labelled sign, never fails)."""
    fn = OBJECTS.get(name)
    accent = EMPHASIS.get(emphasis or "", None)
    if fn is None:
        return OBJECTS["sign"](rng, label or name.replace("_", " ").upper()[:20], accent or INK)
    return fn(rng, label, accent) if accent else fn(rng, label)


def character(style: str, rng: random.Random, label: str | None = None, emphasis: str | None = None) -> Image.Image:
    accent = EMPHASIS.get(emphasis or "", RED)
    if style == "round_head":
        return PEOPLE["round_head"](rng, label, accent)
    return PEOPLE["stick"](rng, label, accent)


__all__ = ["SPRITE_NAMES", "make", "character", "arrow", "timeline", "bar_chart", "PEOPLE", "OBJECTS"]


def contact_sheet(seed: int = 1) -> Image.Image:
    """Every sprite on one paper sheet (6 across), for the snapshot test and for eyeballing the set."""
    from ..canvas import PAPER

    items: list[Image.Image] = []
    for n in SPRITE_NAMES:
        items.append(make(n, random.Random(seed), "VOICESTREAM" if n == "gravestone" else ("$29.7B" if n == "moneybag" else None)))
    items.append(PEOPLE["stick"](random.Random(seed)))
    items.append(PEOPLE["round_head"](random.Random(seed), "STEVE"))
    items.append(PEOPLE["crowd"](random.Random(seed)))
    items.append(arrow(random.Random(seed)))
    items.append(timeline(random.Random(seed), [("1999", "Launch"), ("2004", "Peak"), ("2008", "Shut down")]))
    items.append(bar_chart(random.Random(seed), [("Nextel", "$9B"), ("Sprint", "$35B"), ("AT&T", "$12B")]))
    cell_w, cell_h, cols = 320, 300, 6
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new("RGB", (cell_w * cols, cell_h * rows), (250, 249, 246))
    for i, im in enumerate(items):
        k = min((cell_w - 20) / im.width, (cell_h - 20) / im.height)
        small = im.resize((max(1, int(im.width * k)), max(1, int(im.height * k))), Image.LANCZOS)
        x = (i % cols) * cell_w + (cell_w - small.width) // 2
        y = (i // cols) * cell_h + (cell_h - small.height) // 2
        sheet.paste(small, (x, y), small)
    return sheet
