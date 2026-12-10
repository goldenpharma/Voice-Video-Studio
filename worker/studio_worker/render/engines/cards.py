"""Comparison cards engine (Phase 10), ported from the owner's ai-comparison-video-maker `build_scenes.py` and `hook.py`.

Look: background (246,245,241), ink (22,22,26), grey (128,128,132), red (208,63,45), blue (40,92,180),
green (40,140,80), orange (214,120,40); Inter Bold/Regular and DejaVu Sans Mono. Side names and colours come from the
project (A10.5: blue A, orange B, green C by default), never fixed in code. Scene kinds are functions with the owner's
field names. Drawn at 15 fps and written at 30 (each frame twice, A10.4); the hook is drawn at 30 fps.

Footage scenes (clip, split, chat image strips, score, hook) read the side's recording frames, extracted once at
15 fps (footage.py); a loop never leaves its section. Rule 3: only the scene's own words are drawn — the one extra
label is "Frames shown are from its finished video", and only when the team ticks it (comparison skill lesson).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from .. import canvas as cv
from ..timeline import FPS, H, W
from .doodle import AssetMissing, chapter_label

ENGINE_VERSION = "cards-2"
DRAW_FPS = 15

BG = (246, 245, 241)
INK = (22, 22, 26)
GREY = (128, 128, 132)
LG = (226, 224, 218)
RED = (208, 63, 45)
BLUE = (40, 92, 180)
GREEN = (40, 140, 80)
ORANGE = (214, 120, 40)
WHITE = (255, 255, 255)
COLOURS = {"blue": BLUE, "orange": ORANGE, "green": GREEN, "red": RED, "grey": GREY}
DEFAULT_SIDES = {"A": ("SIDE A", "blue"), "B": ("SIDE B", "orange"), "C": ("SIDE C", "green")}
SAFE = 40  # nothing is drawn closer than this to the frame edge (fit tests check it)
FINISHED_LABEL = "Frames shown are from its finished video"

Col = tuple[int, int, int]


# ---------------------------------------------------------------- helpers (owner's names)


def F(size: float, bold: bool = True, mono: bool = False) -> Any:
    name = ("mono_bold" if bold else "mono") if mono else ("plain" if bold else "plain_regular")
    return cv.font(name, max(6, int(size)))


def cl(t: float) -> float:
    return max(0.0, min(1.0, t))


def eo(t: float) -> float:
    t = cl(t)
    return 1 - (1 - t) ** 3


def bo(t: float, s: float = 1.70158) -> float:
    t = cl(t) - 1
    return 1 + (s + 1) * t**3 + s * t**2


def seg(p: float, a: float, b: float) -> float:
    return cl((p - a) / (b - a)) if b > a else float(p >= a)


def mix(c: Col, f: float, base: Col = BG) -> Col:
    return tuple(int(base[i] + (c[i] - base[i]) * cl(f)) for i in range(3))  # type: ignore[return-value]


def tlen(d: ImageDraw.ImageDraw, s: str, size: float, bold: bool = True, mono: bool = False) -> float:
    return float(d.textlength(s, font=F(size, bold, mono)))


def fitw(d: ImageDraw.ImageDraw, s: str, size: float, maxw: float, bold: bool = True, mono: bool = False, min_size: int = 12) -> int:
    size = int(size)
    while size > min_size and tlen(d, s, size, bold, mono) > maxw:
        size -= 1
    return size


def clip(d: ImageDraw.ImageDraw, s: str, size: float, maxw: float, bold: bool = True, mono: bool = False, min_size: int = 12) -> tuple[str, int]:
    """Shrinks to fit `maxw`; past the smallest size the text is cut and ends in '…' (text never overflows)."""
    s = str(s or "")
    size = fitw(d, s, size, maxw, bold, mono, min_size)
    if tlen(d, s, size, bold, mono) <= maxw:
        return s, size
    while s and tlen(d, s + "…", size, bold, mono) > maxw:
        s = s[:-1]
    return s.rstrip() + "…", size


def tx(d: ImageDraw.ImageDraw, xy: tuple[float, float], s: str, size: float, maxw: float, fill: Col, anchor: str, bold: bool = True, mono: bool = False) -> None:
    """Draws one line of text shrunk (and if need be cut) to `maxw`."""
    s, size = clip(d, s, size, maxw, bold, mono)
    d.text(xy, s, font=F(size, bold, mono), fill=fill, anchor=anchor)


def _split_word(d: ImageDraw.ImageDraw, w: str, size: float, maxw: float, bold: bool, mono: bool) -> list[str]:
    out, cur = [], ""
    for ch in w:
        if cur and tlen(d, cur + ch, size, bold, mono) > maxw:
            out.append(cur)
            cur = ch
        else:
            cur += ch
    return out + ([cur] if cur else [])


def wrap(d: ImageDraw.ImageDraw, s: str, size: float, maxw: float, bold: bool = False, mono: bool = False) -> list[str]:
    out: list[str] = []
    line = ""
    for w in str(s or "").split():
        pieces = _split_word(d, w, size, maxw, bold, mono) if tlen(d, w, size, bold, mono) > maxw else [w]
        for piece in pieces:
            t = (line + " " + piece).strip()
            if not line or tlen(d, t, size, bold, mono) <= maxw:
                line = t
            else:
                out.append(line)
                line = piece
    if line:
        out.append(line)
    return out


def fit_wrap(d: ImageDraw.ImageDraw, s: str, size: float, maxw: float, max_lines: int, bold: bool = False, mono: bool = False, min_size: int = 16) -> tuple[list[str], int]:
    """Wraps into at most `max_lines` lines, shrinking until it fits; past the smallest size the last line ends in '…'."""
    size = int(size)
    while True:
        lines = wrap(d, s, size, maxw, bold, mono)
        if len(lines) <= max_lines or size <= min_size:
            break
        size -= 2
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        last = lines[-1]
        while last and tlen(d, last + "…", size, bold, mono) > maxw:
            last = last[:-1]
        lines[-1] = last.rstrip() + "…"
    return lines, size


def chip(d: ImageDraw.ImageDraw, x: float, y: float, text: str, col: Col, a: float = 1.0, size: int = 34, maxw: float = 900) -> float:
    text, size = clip(d, text, size, maxw - 44)
    w = tlen(d, text, size) + 44
    d.rounded_rectangle([x, y, x + w, y + size + 22], radius=(size + 22) // 2, fill=mix(col, a))
    d.text((x + w / 2, y + (size + 22) / 2), text, font=F(size), fill=mix(WHITE, a, mix(col, a)), anchor="mm")
    return w


def card(img: Image.Image, d: ImageDraw.ImageDraw, box: tuple[int, int, int, int], fr: Image.Image | None, a: float = 1.0, dim: float = 0.0, border: Col | None = None, tint: Col = GREY) -> None:
    """Rounded footage card with a soft shadow (owner's `card`); optional dim and winner border."""
    x0, y0, x1, y1 = box
    if a <= 0:
        return
    sh = Image.new("L", (x1 - x0 + 60, y1 - y0 + 60), 0)
    ImageDraw.Draw(sh).rounded_rectangle([30, 36, x1 - x0 + 30, y1 - y0 + 30], radius=22, fill=int(70 * a))
    sh = sh.filter(ImageFilter.GaussianBlur(14))
    img.paste((0, 0, 0), (x0 - 30, y0 - 30), sh.point(lambda v: v // 2))
    if fr is None:  # no footage (2-minute sample before the recording is uploaded): a quiet panel in the side's colour
        fr = Image.new("RGB", (x1 - x0, y1 - y0), mix(tint, 0.18, WHITE))
        dd = ImageDraw.Draw(fr)
        for k in range(-fr.height, fr.width, 60):
            dd.line([(k, fr.height), (k + fr.height, 0)], fill=mix(tint, 0.26, WHITE), width=14)
    else:
        fr = fr.resize((x1 - x0, y1 - y0), Image.BILINEAR)
    if dim > 0:
        fr = Image.blend(fr, Image.new("RGB", fr.size, BG), dim)
    m = Image.new("L", fr.size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, fr.size[0] - 1, fr.size[1] - 1], radius=20, fill=int(255 * a))
    img.paste(fr, (x0, y0), m)
    if border:
        d.rounded_rectangle([x0 - 6, y0 - 6, x1 + 6, y1 + 6], radius=24, outline=border, width=8)


def caption(d: ImageDraw.ImageDraw, s: str, p: float) -> None:
    if not s:
        return
    a = eo(seg(p, 0.02, 0.15))
    lines, size = fit_wrap(d, s, 50, 1760, 2, bold=True, min_size=26)
    y = 1000 - (len(lines) - 1) * (size + 8) / 2
    for k, ln in enumerate(lines):
        d.text((960, y + k * (size + 8)), ln, font=F(size), fill=mix(INK, a), anchor="mm")


def widget(d: ImageDraw.ImageDraw, x: float, y: float, label: str, big: str, small: str = "", a: float = 1.0, col: Col = INK, w: int = 420) -> None:
    if a <= 0:
        return
    d.rounded_rectangle([x, y, x + w, y + 190], radius=20, fill=mix(WHITE, a), outline=mix(LG, a), width=3)
    tx(d, (x + 30, y + 40), label, 28, w - 60, mix(GREY, a), "lm", False)
    tx(d, (x + 30, y + 105), big, 70, w - 60, mix(col, a), "lm", True, True)
    if small:
        tx(d, (x + 30, y + 160), small, 26, w - 60, mix(GREY, a), "lm")


def check_mark(d: ImageDraw.ImageDraw, x: float, y: float, mark: str, a: float) -> None:
    if mark == "check":
        d.line([(x, y), (x + 14, y + 16), (x + 40, y - 22)], fill=mix(GREEN, a), width=9)
    elif mark == "cross":
        d.line([(x, y - 18), (x + 34, y + 16)], fill=mix(RED, a), width=9)
        d.line([(x + 34, y - 18), (x, y + 16)], fill=mix(RED, a), width=9)
    elif mark == "dot":
        d.ellipse([x + 4, y - 10, x + 26, y + 12], fill=mix(RED, a))


# ---------------------------------------------------------------- sides


@dataclass
class Side:
    slot: str
    name: str
    col: Col
    sections: dict[str, tuple[float, float]] = field(default_factory=dict)
    crops: dict[str, tuple[int, int, int, int]] = field(default_factory=dict)
    width: int = 0
    footage: Any = None  # footage.FrameSet or None


def footage_slots(kind: str, spec: dict[str, Any]) -> list[str]:
    """Side slots a cards scene shows footage from (the pipeline extracts only these recordings)."""
    if kind == "clip" or kind == "recording":
        return [str(spec.get("side") or "A").upper()]
    if kind == "score":
        return [str(spec.get("side") or "A").upper()] if spec.get("section") else []
    if kind in ("split", "hook"):
        return [str(((spec.get(k) if isinstance(spec.get(k), dict) else {}) or {}).get("side") or ("A" if k == "a" else "B")).upper() for k in ("a", "b")]
    if kind == "chat":
        return sorted({str(m.get("side") or "A").upper() for m in spec.get("msgs") or [] if isinstance(m, dict) and m.get("kind") == "images"})
    return []


@dataclass
class Prep:
    scene: dict[str, Any]
    kind: str
    spec: dict[str, Any]
    frames: int
    chapter_no: int
    missing: bool = False
    ai: Any = None  # AiMedia for AI pictures / clips (engines/shared.py)


Kind = Callable[["CardsEngine", ImageDraw.ImageDraw, Image.Image, float, float, dict[str, Any]], None]


class CardsEngine:
    look = "cards"
    version = ENGINE_VERSION

    def __init__(self, project: Any) -> None:
        self.channel_name = str(project.channel_name or "")
        self.chapters = {int(c.get("no", i + 1)): str(c.get("title", "")) for i, c in enumerate(project.chapters or [])}
        self.allow_missing = bool(project.allow_missing)
        self.files = dict(project.files or {})
        self.footage_dirs = dict(project.footage or {})
        self.sides: dict[str, Side] = {}
        for slot, (name, colour) in DEFAULT_SIDES.items():
            self.sides[slot] = Side(slot, name, COLOURS[colour])
        for s in project.sides or []:
            slot = str(s.get("slot") or "")
            if slot not in DEFAULT_SIDES:
                continue
            side = Side(slot, str(s.get("name") or DEFAULT_SIDES[slot][0]).strip().upper()[:40] or DEFAULT_SIDES[slot][0], COLOURS.get(str(s.get("colour") or ""), COLOURS[DEFAULT_SIDES[slot][1]]))
            for sec in s.get("sections") or []:
                try:
                    t0, t1 = float(sec["t0"]), float(sec["t1"])
                except (KeyError, TypeError, ValueError):
                    continue
                if t1 > t0:
                    side.sections[str(sec.get("name") or "")] = (t0, t1)
            for cr in s.get("crops") or []:
                b = cr.get("box") if isinstance(cr, dict) else None
                if isinstance(b, dict) and all(isinstance(b.get(k), (int, float)) for k in ("x0", "y0", "x1", "y1")):
                    side.crops[str(cr.get("name") or "")] = (int(b["x0"]), int(b["y0"]), int(b["x1"]), int(b["y1"]))
            side.width = int(s.get("width") or 0)
            folder = (project.footage or {}).get(slot)
            if folder:
                from ..footage import FrameSet

                side.footage = FrameSet(folder)
            self.sides[slot] = side
        self._chapter_cache: dict[int, str] = {}

    # ------------------------------------------------------------ sides and footage
    def side(self, slot: Any) -> Side:
        return self.sides.get(str(slot or "A").upper(), self.sides["A"])

    def window(self, side: Side, section: Any) -> tuple[float, float]:
        """The section's (t0, t1); the whole recording when the section is unknown or empty."""
        if section and str(section) in side.sections:
            return side.sections[str(section)]
        if side.footage is not None:
            return 0.0, max(0.2, side.footage.duration)
        return 0.0, 1.0

    def footage(self, side: Side, section: Any, t: float, speed: float = 1.0, crop: Any = None) -> Image.Image | None:
        """The frame shown at scene time t: loop = t0 + ((t × speed) mod (t1 − t0)), hard-limited to the section."""
        if side.footage is None:
            return None
        from ..footage import loop_time

        t0, t1 = self.window(side, section)
        fr = side.footage.frame(loop_time(t, t0, t1, speed))
        box = side.crops.get(str(crop)) if crop else None
        if box and side.width:
            k = fr.width / side.width
            x0, y0, x1, y1 = (int(round(v * k)) for v in box)
            x0, y0 = max(0, x0), max(0, y0)
            x1, y1 = min(fr.width, max(x0 + 2, x1)), min(fr.height, max(y0 + 2, y1))
            fr = fr.crop((x0, y0, x1, y1))
        return fr

    def uses_footage(self, kind: str, spec: dict[str, Any]) -> list[str]:
        return footage_slots(kind, spec)

    # ------------------------------------------------------------ engine interface
    def draw_step(self, prep: Prep) -> int:
        return 1 if prep.kind == "hook" else FPS // DRAW_FPS

    def prepare(self, scene: dict[str, Any], frames: int) -> Prep:
        spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
        kind = str(scene.get("kind") or "")
        prep = Prep(scene, kind, spec, max(1, frames), int(scene.get("chapter_no") or 1))
        for slot in self.uses_footage(kind, spec):
            if self.side(slot).footage is None:
                if not self.allow_missing:
                    raise AssetMissing(scene)
                prep.missing = True
        if kind in ("ai_picture", "ai_clip"):
            from .shared import load_ai

            prep.ai = load_ai(scene, self.files, self.footage_dirs)
        return prep

    def header(self, d: ImageDraw.ImageDraw, no: int) -> None:
        label = chapter_label(no, self.chapters.get(no, ""))
        tx(d, (SAFE, 50), label, 24, 700, GREY, "lm")

    def frame(self, prep: Prep, i: int) -> np.ndarray:
        t = i / FPS
        dur = prep.frames / FPS
        p = cl(t / max(1e-6, dur - 1 / DRAW_FPS)) if prep.kind != "hook" else cl(t / dur)
        bg = HOOK_BG if prep.kind == "hook" else BG
        img = Image.new("RGB", (W, H), bg)
        d = ImageDraw.Draw(img)
        if prep.ai is not None:  # AI picture / clip full screen (Phase 11)
            from .shared import ai_frame

            img.paste(Image.fromarray(np.clip(ai_frame(prep.ai, t, dur) + 0.5, 0, 255).astype(np.uint8)))
        else:
            fn = KINDS.get(prep.kind, k_fallback)
            fn(self, d, img, p, t, prep.spec)
        if prep.kind != "hook":
            caption(d, str(prep.spec.get("caption") or ""), p)
            self.header(d, prep.chapter_no)
            # Owner's fades: 3 drawn frames in from the background, 3 out.
            n15 = max(2, int(round(dur * DRAW_FPS)))
            k15 = int(t * DRAW_FPS)
            if k15 < 3:
                img = Image.blend(Image.new("RGB", (W, H), BG), img, (k15 + 1) / 4)
            elif k15 >= n15 - 3 and n15 > 8:
                img = Image.blend(img, Image.new("RGB", (W, H), BG), (k15 - (n15 - 3) + 1) / 4)
        return np.asarray(img, dtype=np.uint8).copy()


HOOK_BG = (12, 12, 14)


# ---------------------------------------------------------------- kinds without footage


def k_title(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    big = str(s.get("big") or "")
    side = eng.sides.get(str(s.get("side") or "").upper()) if s.get("side") else None
    col = side.col if side else INK
    a = bo(seg(p, 0.0, 0.3))
    big, size = clip(d, big, 120, 1520)  # room for the pop overshoot (up to ~10%)
    d.text((960, 470), big, font=F(max(8, int(size * max(0.3, a)))), fill=col, anchor="mm")
    label = str(s.get("chip") or (side.name if side else ""))
    if label:
        ccol = side.col if side else RED
        cut, cs = clip(d, label, 36, 1656)
        w = tlen(d, cut, cs) + 44
        chip(d, 960 - w / 2, 300, label, ccol, eo(seg(p, 0, 0.2)), 36, maxw=1700)
    sub = str(s.get("sub") or "")
    if sub:
        tx(d, (960, 610), sub, 52, 1600, mix(GREY, eo(seg(p, 0.2, 0.45))), "mm", False)


def k_list(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    title = str(s.get("title") or "")
    if title:
        tx(d, (960, 150), title, 76, 1700, INK, "mm")
    items = [str(x) for x in (s.get("items") or [])][:8]
    marks = [str(x) for x in (s.get("marks") or [])]
    quote = str(s.get("quote") or "")
    y0 = 300
    if quote:
        a = eo(seg(p, 0.05, 0.2))
        lines, qs = fit_wrap(d, "“" + quote + "”", 38, 1460, 4)
        lh = int(qs * 1.42)
        d.rounded_rectangle([190, y0 - 20, 1730, y0 + len(lines) * lh + 30], radius=20, fill=mix(WHITE, a), outline=mix(LG, a), width=3)
        by = str(s.get("quote_by") or "In its own words")
        tx(d, (220, y0 - 50), by, 26, 1400, mix(GREY, a), "lm", False)
        for i, ln in enumerate(lines):
            d.text((230, y0 + 10 + i * lh), ln, font=F(qs, False), fill=mix(INK, a), anchor="lm")
        y0 += len(lines) * lh + 120
    room = max(60, min(100, (940 - y0) // max(1, len(items))))
    for i, it in enumerate(items):
        a = eo(seg(p, 0.25 + i * 0.15 / max(1, len(items) / 3), 0.37 + i * 0.15 / max(1, len(items) / 3)))
        y = y0 + i * room
        if a <= 0:
            continue
        m = marks[i] if i < len(marks) else "dot"
        x = 300
        check_mark(d, x, y, m, a)
        tx(d, (x + 70, y), it, min(50, room * 0.6), 1880 - SAFE - x - 70, mix(INK, a), "lm")


def _side_rows(eng: CardsEngine, s: dict[str, Any]) -> list[dict[str, Any]]:
    rows = [r for r in (s.get("rows") or []) if isinstance(r, dict)][:3]
    return rows or [{"side": "A"}, {"side": "B"}]


def k_timers(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    rows = _side_rows(eng, s)
    n = len(rows)
    label = str(s.get("label") or "")
    if label:
        tx(d, (960, 150), label, 56, 1700, INK, "mm")
    gap = 60
    w = min(680, int((W - 2 * SAFE - 40 - gap * (n - 1)) / n))
    total = n * w + (n - 1) * gap
    x0 = (W - total) / 2
    for k, r in enumerate(rows):
        side = eng.side(r.get("side"))
        x = x0 + k * (w + gap)
        a = eo(seg(p, 0.05 + k * 0.15, 0.2 + k * 0.15))
        if a <= 0:
            continue
        chip(d, x, 260, side.name, side.col, a, 36, maxw=w)
        d.rounded_rectangle([x, 340, x + w, 700], radius=24, fill=mix(WHITE, a), outline=mix(LG, a), width=3)
        big = str(r.get("time") or "")
        tx(d, (x + w / 2, 500), big, 140, w - 60, mix(side.col, a), "mm", True, True)
        small = str(r.get("status") or "")
        if small:
            tx(d, (x + w / 2, 640), small, 40, w - 60, mix(GREY, a), "mm")


def k_bars(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    title = str(s.get("title") or "")
    if title:
        tx(d, (960, 170), title, 60, 1700, INK, "mm")
    rows = [r for r in (s.get("rows") or []) if isinstance(r, dict)][:6]
    if not rows:
        return
    top = max((float(r.get("value") or 0) for r in rows), default=1.0)
    biggest = max(float(s.get("max") or 0), top) or 1.0
    step = min(240, 620 // len(rows))
    y0 = 400 - (len(rows) - 2) * step / 4 if len(rows) > 2 else 400
    for i, r in enumerate(rows):
        y = y0 + i * step
        a = eo(seg(p, 0.1 + i * 0.25 / max(1, len(rows) / 2), 0.5 + i * 0.25 / max(1, len(rows) / 2)))
        col = COLOURS.get(str(r.get("colour") or ""), INK)
        lab = str(r.get("label") or "")
        tx(d, (150, y), lab, min(48, step * 0.4), 420, col, "lm")
        bw = max(10.0, 1150 * float(r.get("value") or 0) / biggest * a)
        bh = min(60, step * 0.3)
        d.rounded_rectangle([600, y - bh, 600 + bw, y + bh], radius=16, fill=col)
        txt = str(r.get("text") or "")
        if txt and a > 0.9:
            inside, size = clip(d, txt, min(50, bh * 1.2), max(20, bw - 60))
            if not inside.endswith("…") or bw > 900:
                d.text((630, y), inside, font=F(size), fill=WHITE, anchor="lm")
            else:
                tx(d, (600 + bw + 20, y), txt, min(50, bh * 1.2), max(60, 1880 - SAFE - (620 + bw)), col, "lm")


def k_meter(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    label = str(s.get("label") or "")
    pct = max(0.0, min(100.0, float(s.get("pct") or 0)))
    if label:
        tx(d, (960, 200), label, 52, 1700, INK, "mm")
    d.rounded_rectangle([260, 360, 1660, 500], radius=30, outline=INK, width=6)
    w = 1388 * pct / 100 * eo(seg(p, 0.15, 0.55))
    if w > 40:
        d.rounded_rectangle([266, 366, 266 + w, 494], radius=26, fill=RED)
    d.text((960, 650), "%d%%" % int(round(pct * eo(seg(p, 0.15, 0.55)))), font=F(170), fill=INK, anchor="mm")
    note = str(s.get("note") or "")
    if note:
        a = eo(seg(p, 0.55, 0.7))
        lines, size = fit_wrap(d, note, 38, 1700, 2, min_size=22)
        for k, ln in enumerate(lines):
            d.text((960, 830 + k * (size + 10)), ln, font=F(size, False), fill=mix(GREY, a), anchor="mm")


def k_counter(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    n = float(s.get("n") or 0)
    whole = abs(n - round(n)) < 1e-9
    v = n * eo(seg(p, 0.05, 0.6))
    txt = f"{int(round(v)):,}" if whole else f"{v:,.1f}"
    _, size = clip(d, f"{int(round(n)):,}" if whole else f"{n:,.1f}", 240, 1700)
    tx(d, (960, 470), txt, size, 1700, RED, "mm")
    label = str(s.get("label") or "")
    if label:
        tx(d, (960, 660), label, 56, 1700, INK, "mm")


SCORE_ROWS = {"good": ("THE GOOD", GREEN), "weak": ("THE WEAK", RED), "missing": ("MISSING", BLUE)}


def k_score(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    side = eng.side(s.get("side"))
    a0 = eo(seg(p, 0, 0.1))
    fr = eng.footage(side, s.get("section"), t) if s.get("section") else None
    card(img, d, (110, 200, 750, 560), fr, a0, tint=side.col)
    chip(d, 110, 128, side.name, side.col, a0, maxw=640)
    sc = bo(seg(p, 0.05, 0.25))
    score = str(s.get("score") or "")
    tx(d, (430, 720), score, max(12, int(fitw(d, score, 170, 620) * max(0.2, sc))), 620, RED, "mm")
    note = str(s.get("note") or "")
    if note:
        tx(d, (430, 830), note, 26, 620, GREY, "mm", False)
    rows = [r for r in (s.get("rows") or []) if isinstance(r, dict)][:3]
    for k, r in enumerate(rows):
        a = eo(seg(p, 0.2 + k * 0.25, 0.32 + k * 0.25))
        y = 150 + k * 260
        if a <= 0:
            continue
        lab, col = SCORE_ROWS.get(str(r.get("kind") or "good"), SCORE_ROWS["good"])
        d.rounded_rectangle([830, y, 1810, y + 220], radius=20, fill=mix(WHITE, a), outline=mix(col, a), width=4)
        d.text((870, y + 45), lab, font=F(36), fill=mix(col, a), anchor="lm")
        lines, size = fit_wrap(d, str(r.get("text") or ""), 36, 900, 3, min_size=20)
        for j, ln in enumerate(lines):
            d.text((870, y + 100 + j * (size + 10)), ln, font=F(size, False), fill=mix(INK, a), anchor="lm")


def k_prompt(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    title = str(s.get("title") or "The exact prompt — in the pinned comment")
    tx(d, (960, 120), title, 56, 1700, INK, "mm")
    pr = str(s.get("text") or "")
    d.rounded_rectangle([210, 220, 1710, 820], radius=24, fill=WHITE, outline=LG, width=3)
    lines, size = fit_wrap(d, pr, 40, 1380, 8, min_size=20)
    lh = int(size * 1.55)
    n = int(len(pr) * eo(seg(p, 0.05, 0.6)))
    c = 0
    for i, ln in enumerate(lines):
        vis = ln[: max(0, n - c)]
        c += len(ln) + 1
        d.text((260, 290 + i * lh), vis, font=F(size, False), fill=INK)
    note = str(s.get("chip") or "")
    if note:
        a = eo(seg(p, 0.65, 0.8))
        note, size_c = clip(d, note, 40, 1600)
        w = tlen(d, note, size_c) + 44
        chip(d, 960 - w / 2, 880, note, RED, a, size_c, maxw=1700)


# ---------------------------------------------------------------- kinds with footage


def _note_xy(i: int, n: int, box: tuple[int, int, int, int]) -> tuple[float, float]:
    x0, y0, x1, y1 = box
    return x1 - 40, y0 + 40 + i * 80


def k_clip(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    side = eng.side(s.get("side"))
    a = eo(seg(p, 0, 0.08))
    title = str(s.get("title") or "")
    top = 150 if title else 130
    box = (280, top, 1640, top + 765)
    card(img, d, box, eng.footage(side, s.get("section"), t, float(s.get("speed") or 1.0), s.get("crop")), a, tint=side.col)
    label = side.name + (" · close-up" if s.get("crop") else "")
    w = chip(d, 280, top - 72, label, side.col, a, maxw=700)
    if title:
        tx(d, (1640, top - 50), title, 40, 1640 - (280 + w + 40), INK, "rm")
    raw = s.get("arrows") if isinstance(s.get("arrows"), list) else (s.get("notes") if isinstance(s.get("notes"), list) else [])
    notes = [n for n in raw if isinstance(n, dict) and str(n.get("text") or "").strip()][:3]
    bw, bh = box[2] - box[0], box[3] - box[1]
    for i, n in enumerate(notes):
        b = eo(seg(p, 0.15 + i * 0.15, 0.3 + i * 0.15))
        if b <= 0:
            continue
        txt, size = clip(d, str(n["text"]), 32, 700)
        w = tlen(d, txt, size) + 36
        rx, ry = _note_xy(i, len(notes), box)
        x, y = rx - w, ry
        d.rounded_rectangle([x, y, x + w, y + 58], radius=14, fill=mix(WHITE, b), outline=mix(RED, b), width=4)
        d.text((x + w / 2, y + 29), txt, font=F(size), fill=mix(INK, b), anchor="mm")
        if isinstance(n.get("x"), (int, float)) and isinstance(n.get("y"), (int, float)):
            tgt = (box[0] + cl(float(n["x"])) * bw, box[1] + cl(float(n["y"])) * bh)
            sx = x + w / 2 if abs(tgt[0] - (x + w / 2)) < 300 else (x if tgt[0] < x else x + w)
            sy = y + 58 if tgt[1] > y + 58 else (y if tgt[1] < y else y + 29)
            d.line([(sx, sy), tgt], fill=mix(RED, b), width=5)
            d.ellipse([tgt[0] - 9, tgt[1] - 9, tgt[0] + 9, tgt[1] + 9], fill=mix(RED, b))
    if s.get("finished"):
        d.text((1640, box[3] + 30), FINISHED_LABEL, font=F(24, False), fill=mix(GREY, a), anchor="rm")


def _seg_of(s: dict[str, Any], k: str) -> dict[str, Any]:
    v = s.get(k)
    return v if isinstance(v, dict) else {}


def k_split(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    a = eo(seg(p, 0, 0.08))
    boxes = [(70, 250, 930, 734), (990, 250, 1850, 734)]
    hi = str(s.get("hi") or "none")
    badges = [str(x) for x in (s.get("badges") or [])]
    for k, key in enumerate(("a", "b")):
        g = _seg_of(s, key)
        side = eng.side(g.get("side") or ("A" if key == "a" else "B"))
        dim = 0.65 if hi in ("a", "b") and hi != key else 0.0
        card(img, d, boxes[k], eng.footage(side, g.get("section"), t, 1.0, g.get("crop")), a, dim, border=(side.col if hi == key else None), tint=side.col)
        chip(d, boxes[k][0], 175, side.name, side.col if dim == 0 else mix(side.col, 0.4), a, maxw=860)
        if k < len(badges) and badges[k]:
            b = eo(seg(p, 0.2 + k * 0.1, 0.35 + k * 0.1))
            if b > 0:
                tx(d, ((boxes[k][0] + boxes[k][2]) / 2, 810), badges[k], 54, 860, mix(side.col, b), "mm")
    top = str(s.get("top") or "")
    if top:
        tx(d, (960, 100), top, 58, 1700, INK, "mm")


def chat_window(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, box: tuple[int, int, int, int], head: str, user_msg: str, msgs: list[dict[str, Any]], p: float, t: float, dark: bool) -> None:
    x0, y0, x1, y1 = box
    pb = (30, 31, 36) if dark else WHITE
    fg = (235, 235, 238) if dark else INK
    sub = (150, 150, 158) if dark else GREY
    bar = (44, 45, 52) if dark else (240, 239, 235)
    d.rounded_rectangle([x0, y0, x1, y1], radius=22, fill=pb, outline=(60, 60, 66) if dark else LG, width=3)
    d.rounded_rectangle([x0, y0, x1, y0 + 70], radius=22, fill=bar)
    d.rectangle([x0, y0 + 48, x1, y0 + 70], fill=bar)
    for i, c in enumerate([(236, 106, 94), (244, 190, 80), (98, 196, 98)]):
        d.ellipse([x0 + 26 + i * 34, y0 + 24, x0 + 48 + i * 34, y0 + 46], fill=c)
    if head:
        tx(d, (x0 + 150, y0 + 35), head, 28, x1 - x0 - 190, sub, "lm", False)
    y = y0 + 100
    bottom = y1 - 30
    if user_msg:
        lines, size = fit_wrap(d, user_msg, 27, x1 - x0 - 300, 6, min_size=18)
        lh = int(size * 1.4)
        bh = len(lines) * lh + 30
        bx = x1 - 40 - max(tlen(d, ln, size, False) for ln in lines) - 40
        d.rounded_rectangle([bx, y, x1 - 40, y + bh], radius=18, fill=(58, 59, 68) if dark else (236, 234, 228))
        for i, ln in enumerate(lines):
            d.text((bx + 20, y + 15 + i * lh), ln, font=F(size, False), fill=fg)
        y += bh + 30
    n = len(msgs)
    step = 0.75 / max(1, n)
    for i, m in enumerate(msgs):
        b = eo(seg(p, 0.08 + i * step, 0.08 + i * step + step * 0.6))
        if b <= 0 or y > bottom - 40:
            break
        kind = str(m.get("kind") or "normal")
        txt = str(m.get("text") or "")
        if kind == "tool":
            tx(d, (x0 + 50, y + 18), "▸ " + txt, 27, x1 - x0 - 100, mix(sub, b, pb), "lm", False, True)
            y += 50
        elif kind == "images":
            side = eng.side(m.get("side"))
            t0, t1 = eng.window(side, m.get("section"))
            th = 150
            if y + th > bottom:
                break
            for j, tt in enumerate((t0, t0 + (t1 - t0) / 2)):
                fr = eng.footage(side, m.get("section"), tt - t0)
                tile = fr.resize((267, th), Image.BILINEAR) if fr is not None else Image.new("RGB", (267, th), mix(side.col, 0.2, WHITE))
                img.paste(Image.blend(Image.new("RGB", tile.size, pb), tile, b), (x0 + 50 + j * 290, int(y)))
            y += th + 24
        else:
            col = RED if kind == "highlight" else fg
            bold = kind == "highlight"
            lines, size = fit_wrap(d, txt, 31, x1 - x0 - 100, 6, bold=bold, min_size=20)
            lh = int(size * 1.42)
            for ln in lines:
                if y > bottom - lh:
                    break
                d.text((x0 + 50, y), ln, font=F(size, bold), fill=mix(col, b, pb))
                y += lh
            y += 18


def k_chat(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    dark = str(s.get("style") or "light") == "dark"
    msgs = [m for m in (s.get("msgs") or []) if isinstance(m, dict)][:10]
    widgets = [w for w in (s.get("widgets") or []) if isinstance(w, dict)][:3]
    right = 1360 if widgets else 1810
    left = 110 if widgets else 110
    chat_window(eng, d, img, (left, 90, right, 940), str(s.get("head") or ""), str(s.get("user") or ""), msgs, p, t, dark)
    for i, w in enumerate(widgets):
        at = 0.1 + i * 0.3
        widget(d, 1420, 140 + i * 230, str(w.get("label") or ""), str(w.get("big") or ""), str(w.get("small") or ""), eo(seg(p, at, at + 0.1)), INK)


# ---------------------------------------------------------------- the hook (hook.py): both recordings full screen


def hook_pop(t: float, at: float, dur: float = 0.35) -> float:
    return bo((t - at) / dur, 1.9) if t >= at else 0.0


def _timed(items: Any) -> list[dict[str, Any]]:
    out = [x for x in (items or []) if isinstance(x, dict) and isinstance(x.get("at"), (int, float))]
    return sorted(out, key=lambda x: float(x["at"]))


def hook_caption(s: dict[str, Any], t: float) -> dict[str, Any] | None:
    """The caption on screen at scene time t: the last one whose time has come (pops on the word's timestamp)."""
    shown = [c for c in _timed(s.get("captions")) if float(c["at"]) <= t + 1e-6]
    return shown[-1] if shown else None


def _strip(eng: CardsEngine, side: Side, g: dict[str, Any], t: float) -> Image.Image:
    fr = eng.footage(side, g.get("section"), t)
    if fr is None:
        return Image.new("RGB", (956, H), mix(side.col, 0.35, HOOK_BG))
    k = H / fr.height
    big = fr.resize((max(956, int(round(fr.width * k))), H), Image.BILINEAR)
    cx = cl(float(g.get("x") if isinstance(g.get("x"), (int, float)) else 0.5)) * big.width
    x0 = int(min(max(0, cx - 478), big.width - 956))
    return big.crop((x0, 0, x0 + 956, H))


def _hook_card(img: Image.Image, cx: float, y: float, w: int, h: int, big: str, small: str, col: Col, s: float, big_size: int, small_size: int) -> None:
    if s <= 0:
        return
    lay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ld = ImageDraw.Draw(lay)
    ld.rounded_rectangle([0, 0, w - 1, h - 1], radius=26, fill=(255, 255, 255, 242))
    big, bs = clip(ld, big, big_size, w - 40)
    ld.text((w / 2, h * 0.41 if small else h / 2), big, font=F(bs), fill=col, anchor="mm")
    if small:
        small, ss = clip(ld, small, small_size, w - 40, False)
        ld.text((w / 2, h * 0.79), small, font=F(ss, False), fill=(90, 90, 96), anchor="mm")
    ww, hh = max(1, int(w * s)), max(1, int(h * s))
    lay = lay.resize((ww, hh), Image.LANCZOS)
    img.paste(lay, (int(cx - ww / 2), int(y - hh / 2)), lay)


def outline_text(d: ImageDraw.ImageDraw, xy: tuple[float, float], s: str, size: int) -> None:
    f = F(size)
    for dx in range(-5, 6, 2):
        for dy in range(-5, 6, 2):
            d.text((xy[0] + dx, xy[1] + dy), s, font=f, fill=(15, 15, 18), anchor="mm")
    d.text(xy, s, font=f, fill=WHITE, anchor="mm")


def k_hook(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    ga, gb = _seg_of(s, "a"), _seg_of(s, "b")
    sa, sb = eng.side(ga.get("side") or "A"), eng.side(gb.get("side") or "B")
    L, R = _strip(eng, sa, ga, t), _strip(eng, sb, gb, t)
    labels = {str(x.get("side") or "").upper(): x for x in _timed(s.get("labels"))}
    la, lb = labels.get(sa.slot), labels.get(sb.slot)
    caps = _timed(s.get("captions"))
    if la and lb and float(la["at"]) <= t < float(lb["at"]):
        R = Image.blend(R, Image.new("RGB", R.size, HOOK_BG), 0.55)
    if lb:
        after = [float(c["at"]) for c in caps if float(c["at"]) > float(lb["at"])]
        if float(lb["at"]) <= t < (after[0] if after else float(lb["at"]) + 4.0):
            L = Image.blend(L, Image.new("RGB", L.size, HOOK_BG), 0.55)
    img.paste(L, (0, 0))
    img.paste(R, (964, 0))
    grad = Image.linear_gradient("L").resize((W, 220)).point(lambda v: min(255, int(v * 1.7)))
    img.paste(HOOK_BG, (0, H - 220), grad)
    for side, cx in ((sa, 480), (sb, 1440)):
        lab = labels.get(side.slot)
        if lab:
            _hook_card(img, cx, 115, 440, 130, side.name, str(lab.get("sub") or ""), side.col, hook_pop(t, float(lab["at"])), 46, 28)
        shown = [b for b in _timed(s.get("badges")) if str(b.get("side") or "").upper() == side.slot and float(b["at"]) <= t]
        if shown:
            b = shown[-1]
            col = RED if "/" in str(b.get("big") or "") else side.col
            _hook_card(img, cx, 430, 520, 190, str(b.get("big") or ""), str(b.get("small") or ""), col, hook_pop(t, float(b["at"])), 76, 32)
    cap = hook_caption(s, t)
    if cap:
        text = str(cap.get("text") or "")
        big = bool(cap.get("big"))
        st = float(cap["at"])
        base, _ = clip(d, text, 130 if big else 84, 1700)
        size_max = fitw(d, text, 130 if big else 84, 1600)
        size = max(12, int(size_max * ((0.8 + 0.2 * bo((t - st) / 0.3, 1.9)) if big else (0.85 + 0.15 * bo((t - st) / 0.25, 1.9)))))
        outline_text(d, (960, 760 if big else 900), base if tlen(d, base, size) <= 1760 else clip(d, text, size, 1700)[0], size)


def k_recording(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    from .shared import recording_frame, recording_window

    side = eng.side(s.get("side"))
    if side.footage is None:
        card(img, d, (160, 90, 1760, 990), None, 1.0, tint=side.col)
        return
    arr = recording_frame(side.footage, recording_window(s, side.sections, side.footage), t, BG)
    img.paste(Image.fromarray(arr))
    label = str(s.get("label") or side.name)
    chip(d, 50, 80, label, side.col, 1.0, 30, maxw=900)


def k_fallback(eng: CardsEngine, d: ImageDraw.ImageDraw, img: Image.Image, p: float, t: float, s: dict[str, Any]) -> None:
    """Kinds this look does not draw itself (an AI picture / clip not painted yet): a quiet card in the look's colours."""
    card(img, d, (310, 170, 1610, 890), None, eo(seg(p, 0, 0.08)), tint=GREY)
    texts = [str(x.get("text")) for x in (s.get("text") or []) if isinstance(x, dict) and x.get("text")]
    if texts:
        tx(d, (960, 530), texts[0], 80, 1200, INK, "mm")


KINDS: dict[str, Kind] = {
    "title": k_title,
    "list": k_list,
    "timers": k_timers,
    "bars": k_bars,
    "meter": k_meter,
    "counter": k_counter,
    "score": k_score,
    "prompt": k_prompt,
    "clip": k_clip,
    "split": k_split,
    "chat": k_chat,
    "hook": k_hook,
    "recording": k_recording,
}
