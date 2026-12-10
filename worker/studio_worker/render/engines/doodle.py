"""Doodle engine (Phase 9): whiteboard look of Handset Graveyard, after the owner's mobile-failure skill.

Scenes are data (Phase 7 scene rows). `prepare` draws every item of a scene once (sprites, text, photos) as cached
numpy layers; `frame` composites one frame: paper (or a full-screen photo), items with their delay / pop / draw-on /
bob / sway, a 3% push-in over the scene, then the header (channel name + chapter label, e.g. "07 AMP'D MOBILE").

Rule 17: 1920×1080, 30 fps, palette exactly (paper 250,249,246; ink 24,24,28; red 208,63,45; blue 40,92,160;
grey 150,150,152). Rule 3: the engine never draws labels like "AI illustration" — only the scene's own text.
AI pictures sit inside a photo card by default (or full screen with their move) and AI clips play full screen
(Phase 11, engines/shared.py); an AI scene not painted yet shows a neutral placeholder card.
"""

from __future__ import annotations

import hashlib
import random
import re
from dataclasses import dataclass, field
from typing import Any

import numpy as np
from PIL import Image

from ...common.errors import JobError
from .. import anim, layouts, photo
from .. import sprites as sp
from ..canvas import EMPHASIS, GREY, INK, PAPER, RED, TINT_GREY, Pen, canvas, done, text_layer
from ..timeline import FPS, H, W

ENGINE_VERSION = "doodle-2"
SCENE_FADE_FRAMES = 4
HEADER_POS = (70, 34)
STAGGER = 0.4
PHOTO_KINDS = ("photo_card", "cutout")
PLACEHOLDER_KINDS = ("ai_picture", "ai_clip", "recording")
ROLE_STYLE = {
    "title": ("marker", 104),
    "big": ("marker", 170),
    "label": ("marker", 78),
    "caption": ("hand", 62),
    "quote": ("hand", 74),
    "note": ("hand", 52),
}
SLOT_ORDER = ("main", "a", "b")

PAPER_F = np.array(PAPER, dtype=np.float32)


class AssetMissing(JobError):
    def __init__(self, scene: dict[str, Any]) -> None:
        super().__init__("asset_missing", f"scene {scene.get('idx')}")
        self.scene_idx = int(scene.get("idx") or 0)


@dataclass
class Item:
    layer: anim.Layer
    cx: float
    cy: float
    delay: float = 0.0
    anim: str = "pop"
    bob: float = 0.0
    sway: float = 0.0
    draw_seconds: float = 1.0


@dataclass
class Prepared:
    scene_id: str
    idx: int
    frames: int
    chapter_no: int
    items: list[Item] = field(default_factory=list)
    full: np.ndarray | None = None
    move: str = "push_in"
    fade_in: bool = True
    push: bool = True
    texts: list[str] = field(default_factory=list)
    missing: bool = False
    rec: Any = None  # (FrameSet, (t0, t1)) for a screen recording shown full screen (engines/shared.py)
    ai: Any = None  # AiMedia shown full screen (engines/shared.py)


def seed_for(scene_id: str) -> int:
    return int(hashlib.sha1(str(scene_id).encode("utf-8")).hexdigest()[:8], 16)


def _fit_scale(im: Image.Image, w: float, h: float, cap: float = 1.6) -> float:
    return min(cap, w / max(1, im.width), h / max(1, im.height))


def _layer(im: Image.Image, scale: float = 1.0) -> anim.Layer:
    if abs(scale - 1) > 1e-3:
        im = im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.LANCZOS)
    return anim.to_layer(im)


def _pairs(text: str) -> list[tuple[str, str]]:
    """'1999: Launch; 2004: Peak' or 'Nextel — $9B | Sprint — $35B' → [(a, b), ...]."""
    out = []
    for part in re.split(r"[;|\n]", text or ""):
        part = part.strip()
        if not part:
            continue
        m = re.split(r"\s*(?::|—|–| - |=)\s*", part, maxsplit=1)
        out.append((m[0].strip(), m[1].strip() if len(m) > 1 else ""))
    return out[:8]


def chapter_label(no: int, title: str) -> str:
    return f"{int(no):02d} {str(title or '').upper()}".strip()


class DoodleEngine:
    """The doodle look on the engine interface (engines/__init__.py)."""

    look = "doodle"
    version = ENGINE_VERSION

    def __init__(self, channel_name: str, chapters: list[dict[str, Any]], character_style: str = "stick", files: dict[str, str] | None = None, allow_missing: bool = False, footage: dict[str, str] | None = None) -> None:
        self.channel_name = str(channel_name or "").upper()
        self.chapters = {int(c.get("no", i + 1)): str(c.get("title", "")) for i, c in enumerate(chapters or [])}
        self.character_style = character_style if character_style in ("stick", "round_head", "none") else "stick"
        self.files = files or {}
        self.allow_missing = allow_missing
        self.footage = footage or {}
        self._headers: dict[int, anim.Layer] = {}

    def draw_step(self, prep: Any) -> int:
        return 1

    # ------------------------------------------------------------ header
    def header(self, chapter_no: int) -> anim.Layer:
        """Channel name (small, grey) over the chapter label ("07 AMP'D MOBILE", number in red), top-left."""
        if chapter_no not in self._headers:
            title = self.chapters.get(chapter_no, "").upper()
            parts = [(f"{chapter_no:02d} ", RED)] + ([(title, INK)] if title else [])
            label = text_layer(parts, 46, "marker", 1100)
            top = text_layer(self.channel_name, 22, "plain", 1100, 1, GREY) if self.channel_name else None
            hgt = label.height + (top.height if top else 0)
            out = Image.new("RGBA", (max(label.width, top.width if top else 1), hgt), (0, 0, 0, 0))
            if top:
                out.alpha_composite(top, (0, 0))
            out.alpha_composite(label, (0, top.height if top else 0))
            self._headers[chapter_no] = anim.to_layer(out)
        return self._headers[chapter_no]

    def header_texts(self) -> list[str]:
        return [self.channel_name] + [chapter_label(n, t) for n, t in self.chapters.items()]

    # ------------------------------------------------------------ assets
    def _asset(self, scene: dict[str, Any], order: int) -> dict[str, Any] | None:
        slots = scene.get("slots") or {}
        names = [s for s in SLOT_ORDER if s in slots] + [s for s in slots if s not in SLOT_ORDER]
        if order >= len(names):
            return None
        a = slots[names[order]]
        if not a or not a.get("file") or a.get("file") not in self.files:
            return None
        return a

    def _missing(self, scene: dict[str, Any]) -> Image.Image:
        if not self.allow_missing:
            raise AssetMissing(scene)
        return photo.missing(seed_for(scene.get("id", "")))

    def _photo_layer(self, scene: dict[str, Any], order: int, want: str) -> tuple[Image.Image, bool]:
        a = self._asset(scene, order)
        if a is None:
            return self._missing(scene), True
        path = self.files[a["file"]]
        made = a.get("made") or ""
        if want == "cutout" and made == "cutout":
            return photo.open_photo(path).convert("RGBA"), False
        card = photo.card_image(path, made == "photo_card", a.get("crop"))
        return card.rotate(photo.CARD_TILT, resample=Image.BICUBIC, expand=True), False

    # ------------------------------------------------------------ items
    def _item_image(self, it: dict[str, Any], scene: dict[str, Any], rng: random.Random, slot: layouts.Slot, photo_no: list[int]) -> tuple[Image.Image | None, str, bool]:
        t = it.get("type")
        text = str(it.get("text") or "")
        emph = it.get("emphasis")
        col = EMPHASIS.get(emph or "", INK)
        _, _, w, h = slot
        if t == "sprite":
            return sp.make(str(it.get("name") or "sign"), rng, text or None, emph), "pop", False
        if t == "text":
            return text_layer(text or str(it.get("name") or ""), 96, "marker", w * 0.95, 3, col), "pop", False
        if t in PHOTO_KINDS:
            im, miss = self._photo_layer(scene, photo_no[0], t)
            photo_no[0] += 1
            return im, "pop", miss
        if t == "arrow":
            return sp.arrow(rng, length=max(160, w * 0.8), bend=30, col=col if emph else INK, label=text or None), "draw", False
        if t == "character":
            if self.character_style == "none":
                return (text_layer(text, 70, "hand", w * 0.9, 2, col) if text else None), "pop", False
            return sp.character(self.character_style, rng, text or None, emph), "pop", False
        if t == "crowd":
            return sp.PEOPLE["crowd"](rng, text or None), "pop", False
        if t == "timeline":
            pts = _pairs(text) or [("", text or "")]
            return sp.timeline(rng, pts, width=max(600, w)), "draw", False
        if t == "bars":
            vals = _pairs(text) or [(text, "1")]
            return sp.bar_chart(rng, vals, width=max(500, w), height=max(360, h)), "draw", False
        return None, "pop", False

    def _place(self, prep: Prepared, im: Image.Image, slot: layouts.Slot, delay: float, an: str, bob: float, sway: float, dur: float, cap: float = 1.6) -> None:
        cx, cy, w, h = slot
        k = _fit_scale(im, w, h, cap)
        draw_s = max(0.3, anim.DRAW_SHARE * dur - delay)
        prep.items.append(Item(_layer(im, k), cx, cy, delay, an, bob, sway, draw_s))

    def _doodle(self, prep: Prepared, scene: dict[str, Any], spec: dict[str, Any], rng: random.Random, dur: float) -> None:
        items = [i for i in (spec.get("items") or []) if isinstance(i, dict)][:6]
        extra = [{"type": "text", "text": t.get("text", ""), "emphasis": t.get("emphasis"), "_role": t.get("role")} for t in (spec.get("text") or []) if isinstance(t, dict) and t.get("text")]
        all_items = items + extra
        slots = layouts.assign(str(spec.get("layout") or "single"), [i.get("slot") if isinstance(i.get("slot"), int) else None for i in all_items])
        photo_no = [0]
        for k, (it, slot) in enumerate(zip(all_items, slots)):
            if it.get("_role"):
                fname, size = ROLE_STYLE.get(str(it["_role"]), ROLE_STYLE["label"])
                im: Image.Image | None = text_layer(str(it["text"]), size, fname, slot[2] * 0.95, 3, EMPHASIS.get(it.get("emphasis") or "", INK))
                an, miss = "pop", False
            else:
                im, an, miss = self._item_image(it, scene, rng, slot, photo_no)
            if im is None:
                continue
            prep.missing = prep.missing or miss
            an = str(it.get("anim") or an)
            delay = float(it["delay"]) if isinstance(it.get("delay"), (int, float)) else round(k * STAGGER, 2)
            bob = 6.0 if it.get("bob") else (4.0 if it.get("type") in PHOTO_KINDS else 0.0)
            if isinstance(it.get("turn"), (int, float)):
                sway = abs(float(it["turn"]))
            else:
                sway = 8.0 if it.get("type") == "cutout" else (6.0 if it.get("type") == "photo_card" else 0.0)
            self._place(prep, im, slot, delay, an, bob, sway, dur)

    def _text_card(self, prep: Prepared, spec: dict[str, Any], dur: float) -> None:
        rows = [t for t in (spec.get("text") or []) if isinstance(t, dict) and t.get("text")][:8]
        ims = []
        for t in rows:
            fname, size = ROLE_STYLE.get(str(t.get("role") or "title"), ROLE_STYLE["title"])
            txt = str(t["text"])
            if t.get("role") == "quote":
                txt = f"“{txt}”"
            ims.append(text_layer(txt, size, fname, 1600, 3, EMPHASIS.get(t.get("emphasis") or "", INK)))
        if not ims:
            return
        gap = 24
        total = sum(i.height for i in ims) + gap * (len(ims) - 1)
        k = min(1.0, 800 / max(1, total))
        y = 590 - total * k / 2
        for n, im in enumerate(ims):
            hh = im.height * k
            self._place(prep, im, (960, y + hh / 2, 1700, hh + 2), round(n * 0.35, 2), "pop", 0.0, 0.0, dur, cap=k)
            y += hh + gap * k

    def _source_line(self, prep: Prepared, spec: dict[str, Any]) -> None:
        line = str(spec.get("source_line") or "").strip()
        if line:
            im = text_layer(line if line.lower().startswith("source") else f"Source: {line}", 34, "hand", 1500, 1, GREY)
            prep.items.append(Item(anim.to_layer(im), 80 + im.width / 2, 1040, 0.2, "fade", 0, 0, 1))

    def _placeholder(self, prep: Prepared, spec: dict[str, Any], rng: random.Random, dur: float) -> None:
        """Neutral card for kinds whose engine lands later (AI pictures / clips, recordings). No words about AI."""
        im = canvas(1300, 720)
        p = Pen(im, rng)
        p.round_rect(10, 10, 1290, 710, 30, 7, GREY, TINT_GREY)
        for k in range(9):
            x = 80 + k * 140
            p.line([(x, 680), (x + 260, 40)], 4, PAPER, j=1)  # rule 17: paper stripes, never white
        self._place(prep, done(im), (960, 580, 1300, 720), 0.0, "fade", 0.0, 0.0, dur, cap=1.0)
        texts = [t for t in (spec.get("text") or []) if isinstance(t, dict) and t.get("text")]
        if texts:
            self._text_card(prep, {"text": texts}, dur)

    def _caption_band(self, prep: Prepared, spec: dict[str, Any], rng: random.Random) -> None:
        cap = str(spec.get("caption") or "").strip()
        if cap:
            band = canvas(1720, 120)
            Pen(band, rng).round_rect(6, 6, 1714, 114, 22, 4, INK, PAPER)
            b = done(band)
            t = text_layer(cap, 60, "hand", 1640, 1, INK)
            b.alpha_composite(t, (max(0, (b.width - t.width) // 2), max(0, (b.height - t.height) // 2)))
            prep.items.append(Item(anim.to_layer(b), 960, 990, 0.4, "fade", 0, 0, 1))

    def _recording(self, scene: dict[str, Any], spec: dict[str, Any]) -> Any:
        """A recording attached to this scene (its 15 fps frames were extracted by the pipeline), else None."""
        from ..footage import FrameSet
        from .shared import recording_window

        main = (scene.get("slots") or {}).get("main") if isinstance(scene.get("slots"), dict) else None
        folder = self.footage.get(f"file:{main['file']}") if isinstance(main, dict) and main.get("file") else None
        if not folder:
            return None
        fs = FrameSet(folder)
        return fs, recording_window(spec, {}, fs)

    # ------------------------------------------------------------ public
    def prepare(self, scene: dict[str, Any], frames: int) -> Prepared:
        spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
        kind = str(scene.get("kind") or "")
        rng = random.Random(seed_for(str(scene.get("id", ""))))
        dur = max(frames, 1) / FPS
        prep = Prepared(str(scene.get("id", "")), int(scene.get("idx") or 0), frames, int(scene.get("chapter_no") or 1))
        prep.texts = on_screen_texts(scene)
        if kind == "doodle":
            self._doodle(prep, scene, spec, rng, dur)
        elif kind == "text_card":
            self._text_card(prep, spec, dur)
        elif kind == "timeline":
            pts = [(str(p.get("date", "")), str(p.get("label", ""))) for p in (spec.get("points") or []) if isinstance(p, dict)]
            self._place(prep, sp.timeline(rng, pts or [("", "")], width=1700), (960, 600, 1760, 520), 0.0, "draw", 0.0, 0.0, dur, cap=1.0)
        elif kind == "money_photo":
            amount = str(spec.get("amount") or "")
            a = self._asset(scene, 0)
            if a is not None:
                prep.full = photo.cover(photo.open_photo(self.files[a["file"]], a.get("crop")))
                prep.move, prep.push, prep.fade_in = "push_in", False, False
                card = canvas(1000, 300)
                Pen(card, rng).round_rect(10, 10, 990, 290, 28, 6, INK, PAPER)
                c = done(card)
                t = text_layer(amount, 190, "marker", 900, 1, RED)
                c.alpha_composite(t.resize((min(t.width, 940), int(t.height * min(t.width, 940) / t.width))), (max(0, (c.width - min(t.width, 940)) // 2), max(0, (c.height - t.height) // 2)))
                self._place(prep, c, (960, 560, 1000, 300), 0.3, "pop", 0.0, 0.0, dur, cap=1.0)
            else:
                self._place(prep, sp.make("moneybag", rng, amount, "red"), (960, 580, 700, 760), 0.0, "pop", 0.0, 0.0, dur)
        elif kind == "recording" and self._recording(scene, spec) is not None:
            prep.rec = self._recording(scene, spec)
            prep.push, prep.fade_in = False, False
        elif kind in ("ai_picture", "ai_clip"):
            from .shared import load_ai

            media = load_ai(scene, self.files, self.footage)
            if media is None:
                self._placeholder(prep, spec, rng, dur)
            elif media.kind == "picture" and str(spec.get("frame") or "card") != "full":
                from ...assets.treat import photo_card

                card = photo_card(media.image, max_side=1400).rotate(photo.CARD_TILT, resample=Image.BICUBIC, expand=True)
                self._place(prep, card, (960, 570, 1500, 820), 0.0, "pop", 4.0, 6.0, dur, cap=1.0)
            else:
                prep.ai = media
                prep.push, prep.fade_in = False, False
            if media is not None:
                self._caption_band(prep, spec, rng)
        elif kind == "photo_full":
            a = self._asset(scene, 0)
            if a is None:
                self._place(prep, self._missing(scene), (960, 580, 1300, 800), 0.0, "fade", 0.0, 0.0, dur, cap=1.4)
                prep.missing = True
            else:
                im = photo.open_photo(self.files[a["file"]], a.get("crop"))
                narrow = a.get("gate") == "small_only" or im.width < W
                if im.height > im.width and not narrow:
                    prep.full, prep.move = photo.portrait_cover(im), "portrait"
                elif narrow:  # rule 18 at render time: used smaller, as a photo card
                    card = photo.card_image(self.files[a["file"]], a.get("made") == "photo_card", a.get("crop")).rotate(photo.CARD_TILT, resample=Image.BICUBIC, expand=True)
                    max_w = float(a.get("max_draw_width") or im.width / 1.15)
                    self._place(prep, card, (960, 570, min(1500, max_w), 820), 0.0, "pop", 4.0, 6.0, dur, cap=1.0)
                else:
                    prep.full = photo.cover(im)
                    prep.move = str(spec.get("move") or "push_in")
                if prep.full is not None:
                    prep.push, prep.fade_in = False, False
            self._caption_band(prep, spec, rng)
        else:
            self._placeholder(prep, spec, rng, dur)
        self._source_line(prep, spec)
        return prep

    def frame(self, prep: Prepared, i: int) -> np.ndarray:
        """Frame i (0-based, inside the scene) as uint8 H×W×3."""
        ts = i / FPS
        dur = max(prep.frames, 1) / FPS
        if prep.rec is not None:
            from .shared import recording_frame

            f = recording_frame(prep.rec[0], prep.rec[1], ts, PAPER).astype(np.float32)
        elif prep.ai is not None:
            from .shared import ai_frame

            f = ai_frame(prep.ai, ts, dur).copy()
        elif prep.full is not None:
            f = photo.full_frame(prep.full, ts, dur, prep.move).copy()
        else:
            f = np.empty((H, W, 3), np.float32)
            f[:] = PAPER_F
        for it in prep.items:
            lt = ts - it.delay
            s, a, d = anim.item_state(it.anim, lt, it.draw_seconds)
            if a <= 0 or s <= 0:
                continue
            layer = it.layer
            if d < 1:
                layer = anim.reveal(layer, d)
            if it.sway:
                layer = anim.persp(layer, anim.sway_angle(lt, it.sway))
            if abs(s - 1) > 1e-3:
                layer = anim.scale_layer(layer, s)
            anim.blend(f, layer, it.cx, it.cy + anim.bob_offset(lt, it.bob), a)
        if prep.push:
            f = anim.push_in(f, ts, dur)
        hdr = self.header(prep.chapter_no)
        anim.blend_at(f, hdr, *HEADER_POS)
        if prep.fade_in and i < SCENE_FADE_FRAMES:
            k = (i + 1) / (SCENE_FADE_FRAMES + 1)
            f = PAPER_F * (1 - k) + f * k
        return np.clip(f + 0.5, 0, 255).astype(np.uint8)


def on_screen_texts(scene: dict[str, Any]) -> list[str]:
    """Every piece of text a scene puts on screen (for the spelling and label checks)."""
    spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
    out: list[str] = []
    for it in spec.get("items") or []:
        if isinstance(it, dict) and it.get("text"):
            out.append(str(it["text"]))
    for t in spec.get("text") or []:
        if isinstance(t, dict) and t.get("text"):
            out.append(str(t["text"]))
    for k in ("caption", "amount", "source_line"):
        if spec.get(k):
            out.append(str(spec[k]))
    for p in spec.get("points") or []:
        if isinstance(p, dict):
            out += [str(p.get("date", "")), str(p.get("label", ""))]
    return [t for t in out if t.strip()]


def stills(engine: DoodleEngine, scenes: list[dict[str, Any]], spans: list[Any], times: list[float]) -> list[Image.Image]:
    """Stills mode (kept for Phase 9 callers): see engines.stills."""
    from . import stills as any_stills

    return any_stills(engine, scenes, spans, times)
