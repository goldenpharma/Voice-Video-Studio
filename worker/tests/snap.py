"""Image snapshot helper for the render engines (Phase 10): sheets of stills committed under tests/snapshots/.

Refresh on purpose with UPDATE_SNAPSHOTS=1 .venv/bin/python -m pytest <test file>; then look at the PNG.
"""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

SNAP = Path(__file__).parent / "snapshots"
TILE = (480, 270)


def sheet(images: list[Image.Image], cols: int = 3, tile: tuple[int, int] = TILE) -> Image.Image:
    rows = max(1, (len(images) + cols - 1) // cols)
    out = Image.new("RGB", (tile[0] * cols, tile[1] * rows), (128, 128, 128))
    for k, im in enumerate(images):
        out.paste(im.convert("RGB").resize(tile, Image.LANCZOS), ((k % cols) * tile[0], (k // cols) * tile[1]))
    return out


def _small(im: Image.Image) -> np.ndarray:
    return np.asarray(im.convert("RGB").resize((480, round(480 * im.height / im.width)), Image.LANCZOS), dtype=np.int16)


def check(image: Image.Image, name: str, tolerance: float = 2.0) -> float:
    """Compares `image` with tests/snapshots/<name>.png (mean absolute difference on a 480-px-wide copy)."""
    path = SNAP / f"{name}.png"
    if os.environ.get("UPDATE_SNAPSHOTS") == "1":
        SNAP.mkdir(parents=True, exist_ok=True)
        image.save(path, optimize=True)
    if not path.exists():
        pytest.fail(f"missing tests/snapshots/{name}.png; run with UPDATE_SNAPSHOTS=1")
    with Image.open(path) as ref:
        assert ref.size == image.size, (ref.size, image.size)
        diff = float(np.abs(_small(ref) - _small(image)).mean())
    assert diff <= tolerance, f"{name} differs from its snapshot by {diff:.2f}"
    return diff
