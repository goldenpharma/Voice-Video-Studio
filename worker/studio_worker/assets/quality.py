"""Photo quality gate (rule 18). Same answers as web/src/lib/assets-core.ts (shared/photo-gate-vectors.json).

Sharpness follows the owner's doodle-documentary skill (grey copy, 3×3 Laplacian, ~90 needed) but is measured
fairly (11/12/2026): the photo is fitted into the 1,280-px box it is shown at, 5% is trimmed from each edge (so a
sharp frame around a soft photo cannot lift it), and only the subject is scored, not a plain studio background. Below 90 the photo is rejected; narrower than 2,400 px it is only used smaller (photo card, cut-out
or portrait pan, drawn at most width ÷ 1.15); otherwise it passes. The numbers are always in the message.
"""

from __future__ import annotations

from typing import Literal

import numpy as np
from PIL import Image

MIN_SHARPNESS = 90
FULL_WIDTH = 2400
SMALL_SCALE = 1.15

Gate = Literal["pass", "small_only", "reject"]


EDGE_TRIM = 0.05
# Fair measure (11/12/2026: sharp Wikimedia studio shots on white read 42): the photo is first fitted into the
# 1,280-px box it is roughly shown at, and only the tiles that hold something (the subject, not a plain background)
# are scored.
WORK_BOX = 1280
TILE = 32
FLAT_STD = 3.0  # a tile whose grey and Laplacian both vary less than this is plain background
MIN_BUSY_SHARE = 0.05


def sharpness(im: Image.Image) -> float:
    """Laplacian energy of the subject: grey copy fitted into 1,280 × 1,280 px, 5% trimmed from each edge, 3×3
    Laplacian, then the mean squared response over the 32-px tiles that are not plain background. A big clean
    product photo on white scores on its product, and the number no longer falls as the photo gets bigger.
    (With almost no busy tiles the whole picture is scored, as before.)"""
    g = im.convert("L")
    w, h = g.size
    k = min(WORK_BOX / w, WORK_BOX / h)
    g = g.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
    a = np.asarray(g, dtype=np.float64)
    gh, gw = a.shape
    mx, my = max(2, round(gw * EDGE_TRIM)), max(2, round(gh * EDGE_TRIM))
    if gw - 2 * mx >= 16 and gh - 2 * my >= 16:
        a = a[my : gh - my, mx : gw - mx]
    if a.shape[0] < 3 or a.shape[1] < 3:
        return 0.0
    lap = a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:] - 4 * a[1:-1, 1:-1]
    src = a[1:-1, 1:-1]
    lh, lw = lap.shape
    th, tw = lh // TILE, lw // TILE
    if th < 2 or tw < 2:
        return float(lap.var())

    def tiles(x: np.ndarray) -> np.ndarray:
        return x[: th * TILE, : tw * TILE].reshape(th, TILE, tw, TILE).swapaxes(1, 2).reshape(th * tw, -1)

    lt, st = tiles(lap), tiles(src)
    busy = (st.std(axis=1) >= FLAT_STD) | (lt.std(axis=1) >= FLAT_STD)
    if busy.sum() < max(4, MIN_BUSY_SHARE * len(busy)):
        return float(lap.var())
    return float(np.mean(lt[busy] ** 2))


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
