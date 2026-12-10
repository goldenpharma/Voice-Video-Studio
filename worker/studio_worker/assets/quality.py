"""Photo quality gate (rule 18). Same answers as web/src/lib/assets-core.ts (shared/photo-gate-vectors.json).

Sharpness is measured as in the owner's doodle-documentary skill: grey, resize to 900 px wide, 3×3 Laplacian
kernel, variance — on the inner part of the photo only (5% trimmed from each edge, and the filter's own unfiltered
1-px rim dropped), so a sharp frame, border or edge line around a soft photo cannot lift the number past the gate. Below 90 the photo is rejected; narrower than 2,400 px it is only used smaller (photo card, cut-out
or portrait pan, drawn at most width ÷ 1.15); otherwise it passes. The numbers are always in the message.
"""

from __future__ import annotations

from typing import Literal

from PIL import Image, ImageFilter, ImageStat

MIN_SHARPNESS = 90
FULL_WIDTH = 2400
SMALL_SCALE = 1.15

Gate = Literal["pass", "small_only", "reject"]


EDGE_TRIM = 0.05


def sharpness(im: Image.Image) -> float:
    """Laplacian variance on a 900-px-wide grey copy (the skill's recipe), measured inside the edges."""
    w, h = im.size
    g = im.convert("L").resize((900, max(1, int(900 * h / w))), Image.LANCZOS)
    gw, gh = g.size
    mx, my = max(2, round(gw * EDGE_TRIM)), max(2, round(gh * EDGE_TRIM))
    if gw - 2 * mx >= 16 and gh - 2 * my >= 16:
        g = g.crop((mx, my, gw - mx, gh - my))
    lap = g.filter(ImageFilter.Kernel((3, 3), [0, 1, 0, 1, -4, 1, 0, 1, 0], scale=1))
    lw, lh = lap.size
    if lw > 4 and lh > 4:
        lap = lap.crop((1, 1, lw - 1, lh - 1))  # Pillow leaves the outer 1-px rim unfiltered
    return float(ImageStat.Stat(lap).stddev[0] ** 2)


def indian(n: int) -> str:
    """1,25,000 style grouping (CLAUDE.md: Indian digit grouping)."""
    s = str(abs(int(n)))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    return ("-" if n < 0 else "") + s


def gate_for(width: int, sharp: float) -> Gate:
    if sharp < MIN_SHARPNESS:
        return "reject"
    if width < FULL_WIDTH:
        return "small_only"
    return "pass"


def max_draw_width(width: int, gate: str) -> int | None:
    return int(width / SMALL_SCALE) if gate == "small_only" or (gate == "reject" and width < FULL_WIDTH) else None


def quality_lines(width: int, sharp: float) -> list[str]:
    if width >= FULL_WIDTH:
        w = f"Width {indian(width)} px — good for full screen"
    else:
        w = f"Width {indian(width)} px — too narrow for full screen (needs about 2,400). It will be used smaller, as a photo card."
    s_num = indian(int(sharp))
    s = f"Sharpness {s_num} — good" if sharp >= MIN_SHARPNESS else f"Sharpness {s_num} — too blurry (needs 90). Pick another photo."
    return [w, s]
