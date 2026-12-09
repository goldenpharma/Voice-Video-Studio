"""AI-painted look (Phase 11): full-screen painted pictures and clips with clean, quiet text.

Scenes: `ai_picture` (the painted picture covering 1920×1080 with its move), `ai_clip` (plays once, then holds its
last frame with a 3% push-in), `photo_full` (rule 2: real products and buildings stay real photos), `text_card`,
`title_card` and `recording` (engines/shared.py). Captions sit on a soft dark gradient at the bottom; the chapter
label is small at the top left. Rule 3: only the scene's own words are drawn — never "AI" labels.
An AI scene not painted yet shows a quiet panel (the app keeps the full film from being built until all are painted).
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

from .. import photo
from ..timeline import FPS, H, W
from .cards import F, fit_wrap, tx
from .doodle import AssetMissing, chapter_label, seed_for

ENGINE_VERSION = "painted-1"
SAFE = 60
BG = (20, 20, 24)
PANEL = (38, 38, 44)
TEXT = (244, 242, 236)
DIM = (176, 174, 166)
ACCENT = (208, 63, 45)
FADE_FRAMES = 6


@dataclass
class Prep:
    scene: dict[str, Any]
    kind: str
    spec: dict[str, Any]
    frames: int
    chapter_no: int
    ai: Any = None  # AiMedia (shared.py)
    full: np.ndarray | None = None  # real photo, covered
    move: str = "push_in"
    rec: Any = None  # (FrameSet, (t0, t1))
    missing: bool = False


def _backdrop() -> np.ndarray:
    """A soft vignette on the dark background (text cards and not-painted-yet panels)."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt(((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
    k = np.clip(1.15 - 0.35 * r, 0.6, 1.15)[..., None]
    return np.clip(np.array(BG, np.float32) * k + 6 * (1 - r[..., None].clip(0, 1)), 0, 255)


class PaintedEngine:
    look = "painted"
    version = ENGINE_VERSION

    def __init__(self, project: Any) -> None:
        self.chapters = {int(c.get("no", i + 1)): str(c.get("title", "")) for i, c in enumerate(project.chapters or [])}
        self.files = dict(project.files or {})
        self.footage_dirs = dict(project.footage or {})
        self.allow_missing = bool(project.allow_missing)
        self._bg: np.ndarray | None = None

    def backdrop(self) -> np.ndarray:
        if self._bg is None:
            self._bg = _backdrop()
        return self._bg

    def draw_step(self, prep: Prep) -> int:
        return 1

    # ------------------------------------------------------------ prepare
    def prepare(self, scene: dict[str, Any], frames: int) -> Prep:
        from .shared import load_ai, recording_window

        spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
        kind = str(scene.get("kind") or "")
        prep = Prep(scene, kind, spec, max(1, frames), int(scene.get("chapter_no") or 1))
        slots = scene.get("slots") if isinstance(scene.get("slots"), dict) else {}
        main = slots.get("main") if isinstance(slots.get("main"), dict) else None
        if kind in ("ai_picture", "ai_clip"):
            prep.ai = load_ai(scene, self.files, self.footage_dirs)
            prep.missing = prep.ai is None
        elif kind == "photo_full":
            if not main or not main.get("file") or main["file"] not in self.files:
                if not self.allow_missing:
                    raise AssetMissing(scene)
                prep.missing = True
            else:
                im = photo.open_photo(self.files[main["file"]], main.get("crop"))
                if im.height > im.width:
                    prep.full, prep.move = photo.portrait_cover(im), "portrait"
                else:
                    prep.full, prep.move = photo.cover(im), str(spec.get("move") or "push_in")
        elif kind == "recording" and main and main.get("file"):
            folder = self.footage_dirs.get(f"file:{main['file']}")
            if folder:
                from ..footage import FrameSet

                fs = FrameSet(folder)
                prep.rec = (fs, recording_window(spec, {}, fs))
        return prep

    # ------------------------------------------------------------ frame
    def frame(self, prep: Prep, i: int) -> np.ndarray:
        t = i / FPS
        dur = prep.frames / FPS
        if prep.ai is not None:
            from .shared import ai_frame

            f = ai_frame(prep.ai, t, dur)
        elif prep.full is not None:
            f = photo.full_frame(prep.full, t, dur, prep.move)
        elif prep.rec is not None:
            from .shared import recording_frame

            f = recording_frame(prep.rec[0], prep.rec[1], t, BG).astype(np.float32)
        else:
            f = self.backdrop()
        img = Image.fromarray(np.clip(f + 0.5, 0, 255).astype(np.uint8))
        d = ImageDraw.Draw(img)
        if prep.kind == "title_card":
            self._title(d, prep.spec)
        elif prep.kind == "text_card":
            self._text(d, prep.spec)
        elif prep.missing or (prep.kind not in ("ai_picture", "ai_clip", "photo_full", "recording")):
            self._panel(d, prep)
        self._caption(img, str(prep.spec.get("caption") or ""))
        self._source(d, prep.spec)
        self._header(img, prep.chapter_no)
        out = np.asarray(img, dtype=np.float32)
        if i < FADE_FRAMES:
            k = (i + 1) / (FADE_FRAMES + 1)
            out = np.array(BG, np.float32) * (1 - k) + out * k
        return np.clip(out + 0.5, 0, 255).astype(np.uint8)

    def _header(self, img: Image.Image, no: int) -> None:
        label = chapter_label(no, self.chapters.get(no, ""))
        if not label:
            return
        d = ImageDraw.Draw(img)
        tx(d, (SAFE + 2, 62), label, 28, 900, (0, 0, 0), "lm")  # soft shadow so it reads on any picture
        tx(d, (SAFE, 60), label, 28, 900, TEXT, "lm")

    def _title(self, d: ImageDraw.ImageDraw, spec: dict[str, Any]) -> None:
        big = str(spec.get("big") or "")
        lines, size = fit_wrap(d, big, 120, 1600, 2, bold=True, min_size=40)
        y = 500 - (len(lines) - 1) * (size + 10) / 2
        for k, ln in enumerate(lines):
            d.text((960, y + k * (size + 10)), ln, font=F(size), fill=TEXT, anchor="mm")
        bottom = y + (len(lines) - 1) * (size + 10) + size * 0.7
        d.rectangle([900, bottom + 10, 1020, bottom + 16], fill=ACCENT)
        if spec.get("sub"):
            tx(d, (960, bottom + 70), str(spec["sub"]), 48, 1500, DIM, "mm", False)

    def _text(self, d: ImageDraw.ImageDraw, spec: dict[str, Any]) -> None:
        rows = [x for x in (spec.get("text") or []) if isinstance(x, dict) and x.get("text")]
        if not rows:
            return
        sizes = {"big": 120, "title": 88, "label": 64, "quote": 64, "caption": 52, "note": 44}
        blocks: list[tuple[list[str], int, tuple[int, int, int], bool]] = []
        for r in rows:
            role = str(r.get("role") or "title")
            txt = f"“{r['text']}”" if role == "quote" else str(r["text"])
            col = ACCENT if r.get("emphasis") == "red" else (120, 160, 220) if r.get("emphasis") == "blue" else TEXT
            bold = role in ("big", "title", "label")
            lines, size = fit_wrap(d, txt, sizes.get(role, 72), 1600, 3, bold=bold, min_size=28)
            blocks.append((lines, size, col, bold))
        total = sum(len(ls) * (s + 10) for ls, s, _, _ in blocks) + 24 * (len(blocks) - 1)
        k = min(1.0, 820 / max(1, total))
        y = 560 - total * k / 2
        for lines, size, col, bold in blocks:
            sz = max(20, int(size * k))
            for ln in lines:
                d.text((960, y + sz / 2), ln, font=F(sz, bold), fill=col, anchor="mm")
                y += sz + 10 * k
            y += 24 * k

    def _panel(self, d: ImageDraw.ImageDraw, prep: Prep) -> None:
        rng = random.Random(seed_for(str(prep.scene.get("id", ""))))
        inset = 6 + rng.randint(0, 4)
        d.rounded_rectangle([310 + inset, 170, 1610 - inset, 890], radius=28, fill=PANEL)
        texts = [str(x.get("text")) for x in (prep.spec.get("text") or []) if isinstance(x, dict) and x.get("text")]
        if texts:
            tx(d, (960, 530), texts[0], 72, 1200, TEXT, "mm")

    def _caption(self, img: Image.Image, text: str) -> None:
        if not text:
            return
        g = Image.linear_gradient("L").resize((W, 320)).point(lambda v: int(v * 0.8))
        img.paste(BG, (0, H - 320), g)
        d = ImageDraw.Draw(img)
        lines, size = fit_wrap(d, text, 54, W - 2 * SAFE - 200, 2, bold=True, min_size=28)
        y = H - 110 - (len(lines) - 1) * (size + 8)
        for k, ln in enumerate(lines):
            d.text((960, y + k * (size + 8)), ln, font=F(size), fill=TEXT, anchor="mm")

    def _source(self, d: ImageDraw.ImageDraw, spec: dict[str, Any]) -> None:
        line = str(spec.get("source_line") or "").strip()
        if line:
            tx(d, (W - SAFE, H - 30), line if line.lower().startswith("source") else f"Source: {line}", 26, 900, DIM, "rs", False)
