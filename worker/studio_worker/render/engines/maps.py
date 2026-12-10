"""Dark cinematic maps engine (Phase 10) for The Vanishing Road.

Look (A10.2): background (14,16,22), land (34,38,48), borders (70,76,90), highlighted regions red (208,63,45) at 70%
with a soft glow, routes red with a moving bright head, labels off-white (235,232,225) in Barlow Condensed, place
names in small caps; subtle film grain and a vignette; slow camera move between the start and end views (ease
in-out); photos full frame with a 4% push-in and a dark gradient at the bottom for labels; date and quote cards in
off-white on dark with a thin red rule; a scene's source line bottom-left in small text.

Map shapes: Natural Earth (public domain), 1:50m countries and states / provinces, 1:10m populated places, bundled in
worker/assets/maps (worker/scripts/prep_maps.py). Projection: equirectangular cropped to the view, Mercator when the
scene's views are narrower than 60° of longitude. Drawn with Pillow at ×2. No online map tiles, no third-party styles.
Rule 18 at render time: a photo too narrow for a full-frame push-in is shown smaller, as a framed photo.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from .. import canvas as cv
from .. import photo
from ..timeline import FPS, H, W
from .doodle import AssetMissing, chapter_label

ENGINE_VERSION = "maps-3"  # 3: grain on fours (same drawing, smaller files)
S = 2

BG = (14, 16, 22)
LAND = (34, 38, 48)
BORDER = (70, 76, 90)
RED = (208, 63, 45)
LABEL = (235, 232, 225)
DIM = (150, 148, 142)
HIGHLIGHT_ALPHA = 0.7
PUSH = 0.04
SAFE = 60
GRAIN = 4.0
# The grain pattern changes every 4th frame (7.5 times a second), like film grain "on fours". A new noise pattern on
# every frame made each frame unlike the last, so the encoder spent most of its time (and bits) on noise.
GRAIN_EVERY = 4

VIEWS: dict[str, tuple[float, float, float, float]] = {  # lon0, lat0, lon1, lat1
    "world": (-170.0, -58.0, 190.0, 82.0),
    "europe": (-25.0, 34.0, 45.0, 71.0),
    "middle_east": (25.0, 12.0, 63.0, 42.0),
    "central_asia": (45.0, 30.0, 90.0, 56.0),
    "south_asia": (60.0, 5.0, 98.0, 37.0),
    "east_asia": (95.0, 15.0, 150.0, 55.0),
    "africa": (-20.0, -36.0, 55.0, 38.0),
    "americas": (-170.0, -56.0, -30.0, 75.0),
}
VIEW_NAMES = tuple(VIEWS) + ("fit",)
MERCATOR_BELOW = 60.0

Col = tuple[int, int, int]


# ---------------------------------------------------------------- data


@lru_cache(maxsize=1)
def countries() -> list[dict[str, Any]]:
    return json.loads((cv.assets_dir() / "maps" / "countries.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def states() -> list[dict[str, Any]]:
    return json.loads((cv.assets_dir() / "maps" / "admin1.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def places() -> list[list[Any]]:
    return json.loads((cv.assets_dir() / "maps" / "places.json").read_text(encoding="utf-8"))


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


@lru_cache(maxsize=1)
def _region_index() -> dict[str, list[dict[str, Any]]]:
    idx: dict[str, list[dict[str, Any]]] = {}
    for c in countries():
        for k in {c["name"], c.get("long") or "", c.get("admin") or "", c.get("iso") or ""}:
            if k:
                idx.setdefault(_norm(k), []).append(c)
    for st in states():
        for k in (st["name"], f"{st['name']}, {st['country']}"):
            idx.setdefault(_norm(k), []).append(st)
    return idx


def find_region(name: str) -> dict[str, Any] | None:
    """A country (by name, long name or ISO code) or a state / province ("Texas" or "Texas, United States of America")."""
    hits = _region_index().get(_norm(name))
    return hits[0] if hits else None


# Common English spellings the place list writes another way.
SPELLINGS = {"samarkand": "samarqand", "constantinople": "istanbul", "peking": "beijing", "kiev": "kyiv", "tashkent": "toshkent"}


@lru_cache(maxsize=1)
def _place_index() -> dict[str, list[Any]]:
    idx: dict[str, list[Any]] = {}
    for p in places():  # biggest first, so a bare name finds the best-known place
        for n in [p[0], *(p[5] if len(p) > 5 else [])]:
            idx.setdefault(_norm(n), p)
            idx.setdefault(_norm(f"{n}, {p[1]}"), p)
    return idx


def find_place(name: str) -> tuple[float, float, str] | None:
    key = _norm(name)
    p = _place_index().get(key) or _place_index().get(SPELLINGS.get(key, "\0"))
    return (float(p[2]), float(p[3]), str(p[0])) if p else None


def stop_of(s: dict[str, Any]) -> tuple[float, float, str] | None:
    """(lat, lon, label) of a route stop: typed coordinates win, else the place from the bundled list."""
    lab = str(s.get("label") or s.get("place") or "").strip()
    if isinstance(s.get("lat"), (int, float)) and isinstance(s.get("lon"), (int, float)):
        return float(s["lat"]), float(s["lon"]), lab
    hit = find_place(str(s.get("place") or ""))
    return (hit[0], hit[1], lab or hit[2]) if hit else None


# ---------------------------------------------------------------- projection and camera


def merc_y(lat: np.ndarray | float) -> Any:
    lat = np.clip(lat, -84.0, 84.0)
    return np.degrees(np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)))


def project(lon: Any, lat: Any, mercator: bool) -> tuple[Any, Any]:
    return lon, (merc_y(lat) if mercator else lat)


def bbox_of(rings: list[list[list[float]]]) -> tuple[float, float, float, float]:
    a = np.concatenate([np.asarray(r) for r in rings])
    return float(a[:, 0].min()), float(a[:, 1].min()), float(a[:, 0].max()), float(a[:, 1].max())


def fit_view(boxes: list[tuple[float, float, float, float]], pad: float = 0.35, min_span: float = 8.0) -> tuple[float, float, float, float]:
    x0 = min(b[0] for b in boxes)
    y0 = min(b[1] for b in boxes)
    x1 = max(b[2] for b in boxes)
    y1 = max(b[3] for b in boxes)
    w, h = max(min_span, x1 - x0), max(min_span * 0.6, y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    w, h = w * (1 + pad), h * (1 + pad)
    return cx - w / 2, max(-80.0, cy - h / 2), cx + w / 2, min(84.0, cy + h / 2)


def frame_view(v: tuple[float, float, float, float], mercator: bool) -> tuple[float, float, float, float]:
    """The view in projected units, widened to 16:9 around its centre."""
    x0, y0 = project(v[0], v[1], mercator)
    x1, y1 = project(v[2], v[3], mercator)
    w, h = x1 - x0, y1 - y0
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if w / max(h, 1e-6) < W / H:
        w = h * W / H
    else:
        h = w * H / W
    return float(cx - w / 2), float(cy - h / 2), float(cx + w / 2), float(cy + h / 2)


def ease(p: float) -> float:
    p = max(0.0, min(1.0, p))
    return p * p * (3 - 2 * p)


def lerp_view(a: tuple[float, ...], b: tuple[float, ...], k: float) -> tuple[float, float, float, float]:
    # Zoom in log space so the move feels even, centre linearly.
    wa, wb = a[2] - a[0], b[2] - b[0]
    w = math.exp(math.log(wa) + (math.log(wb) - math.log(wa)) * k)
    h = w * H / W
    cx = (a[0] + a[2]) / 2 + ((b[0] + b[2]) / 2 - (a[0] + a[2]) / 2) * k
    cy = (a[1] + a[3]) / 2 + ((b[1] + b[3]) / 2 - (a[1] + a[3]) / 2) * k
    return cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2


# ---------------------------------------------------------------- text


def font(px: float, bold: bool = False) -> Any:
    return cv.font("barlow_bold" if bold else "barlow", max(6, int(px)))


def fit(d: ImageDraw.ImageDraw, s: str, px: float, maxw: float, bold: bool = False, min_px: int = 14) -> tuple[str, int]:
    px = int(px)
    while px > min_px and d.textlength(s, font=font(px, bold)) > maxw:
        px -= 1
    if d.textlength(s, font=font(px, bold)) > maxw:
        while s and d.textlength(s + "…", font=font(px, bold)) > maxw:
            s = s[:-1]
        s = s.rstrip() + "…"
    return s, px


def wrap(d: ImageDraw.ImageDraw, s: str, px: float, maxw: float, max_lines: int, bold: bool = False, min_px: int = 22) -> tuple[list[str], int]:
    px = int(px)
    while True:
        lines: list[str] = []
        cur = ""
        for w in str(s or "").split():
            t = (cur + " " + w).strip()
            if cur and d.textlength(t, font=font(px, bold)) > maxw:
                lines.append(cur)
                cur = w
            else:
                cur = t
        if cur:
            lines.append(cur)
        ok = len(lines) <= max_lines and all(d.textlength(ln, font=font(px, bold)) <= maxw for ln in lines)
        if ok or px <= min_px:
            break
        px -= 2
    out = []
    for ln in lines[:max_lines]:
        out.append(fit(d, ln, px, maxw, bold, min_px=px)[0])
    if len(lines) > max_lines:
        out[-1] = fit(d, out[-1] + " …", px, maxw, bold, min_px=px)[0]
    return out, px


def small_caps(d: ImageDraw.ImageDraw, xy: tuple[float, float], s: str, px: int, fill: Col, anchor: str = "mm", maxw: float = 600) -> tuple[float, float, float, float]:
    """Place names in small caps (capitals at full size, the rest as smaller capitals). Returns the drawn box."""
    s, px = fit(d, s.upper(), px, maxw, True, min_px=12)
    bbox = d.textbbox(xy, s, font=font(px, True), anchor=anchor)
    d.text(xy, s, font=font(px, True), fill=fill, anchor=anchor)
    return bbox


# ---------------------------------------------------------------- finishing: grain + vignette


@lru_cache(maxsize=1)
def vignette() -> np.ndarray:
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt(((x - W / 2) / (W / 2)) ** 2 + ((y - H / 2) / (H / 2)) ** 2)
    return np.clip(1.0 - 0.38 * np.clip(r - 0.45, 0, None) ** 1.6, 0.55, 1.0)[..., None]


@lru_cache(maxsize=1)
def grain_tiles() -> np.ndarray:
    rng = np.random.default_rng(17)
    return rng.normal(0, GRAIN, size=(4, H // 2, W // 2, 1)).astype(np.float32)


@lru_cache(maxsize=1)
def grain_full() -> np.ndarray:
    """The four grain tiles at full size with the +0.5 rounding folded in (made once per process, not per frame)."""
    return np.repeat(np.repeat(grain_tiles(), 2, axis=1), 2, axis=2) + np.float32(0.5)


def finish(img: np.ndarray, i: int) -> np.ndarray:
    f = img.astype(np.float32)
    f *= vignette()
    f += grain_full()[(i // GRAIN_EVERY) % 4]
    np.clip(f, 0, 255, out=f)
    return f.astype(np.uint8)


@lru_cache(maxsize=1)
def caption_shade() -> Image.Image:
    return Image.linear_gradient("L").resize((W, 360)).point(lambda v: int(v * 0.85))


def _box(pts: list[tuple[float, float]], margin: float) -> tuple[int, int, int, int]:
    """The frame area around some points, `margin` px wider on every side (clipped to the frame)."""
    xs, ys = [q[0] for q in pts], [q[1] for q in pts]
    return (max(0, int(min(xs) - margin)), max(0, int(min(ys) - margin)), min(W, int(max(xs) + margin) + 1), min(H, int(max(ys) + margin) + 1))


def glow_over(img: Image.Image, box: tuple[int, int, int, int], draw: Any, blur: float, colour: Col, scale: float = 1.0) -> Image.Image:
    """A blurred glow of whatever `draw(d, dx, dy)` paints, worked out only inside `box` (the rest of the mask is empty,
    so blurring the whole frame gave the same picture at many times the cost)."""
    x0, y0, x1, y1 = box
    if x1 <= x0 or y1 <= y0:
        return img
    m = Image.new("L", (x1 - x0, y1 - y0), 0)
    draw(ImageDraw.Draw(m), -x0, -y0)
    m = m.filter(ImageFilter.GaussianBlur(blur))
    if scale != 1.0:
        m = m.point(lambda v: int(v * scale))
    part = Image.composite(Image.new("RGB", m.size, colour), img.crop(box), m)
    img.paste(part, box[:2])
    return img


# ---------------------------------------------------------------- prepared scenes


@dataclass
class Prep:
    scene: dict[str, Any]
    kind: str
    spec: dict[str, Any]
    frames: int
    chapter_no: int
    mercator: bool = False
    view_a: tuple[float, float, float, float] = (0, 0, 1, 1)
    view_b: tuple[float, float, float, float] = (0, 0, 1, 1)
    regions: list[dict[str, Any]] = field(default_factory=list)
    stops: list[tuple[float, float, str]] = field(default_factory=list)
    photos: list[Any] = field(default_factory=list)  # (array, move, narrow)
    missing: bool = False
    ai: Any = None  # AiMedia for AI pictures / clips (engines/shared.py)
    labels: list[tuple[str, float, float]] = field(default_factory=list)  # (text, lon, lat) for the label-fit check


class MapsEngine:
    look = "maps"
    version = ENGINE_VERSION

    def __init__(self, project: Any) -> None:
        self.channel_name = str(project.channel_name or "")
        self.chapters = {int(c.get("no", i + 1)): str(c.get("title", "")) for i, c in enumerate(project.chapters or [])}
        self.files = project.files or {}
        self.footage_dirs = dict(project.footage or {})
        self.allow_missing = bool(project.allow_missing)
        self._proj_cache: dict[tuple[int, bool], list[tuple[np.ndarray, tuple[float, float, float, float]]]] = {}
        # Last drawn map / region frame / scaled photo: the camera stops for the last 15% of a scene (and a route whose
        # start and end views match never moves), so those frames reuse one drawing instead of redrawing every country.
        self._base: tuple[Any, Image.Image] | None = None
        self._region: tuple[Any, Image.Image] | None = None
        self._covers: dict[int, tuple[Any, np.ndarray]] = {}
        self._finished: tuple[int, np.ndarray, np.ndarray] | None = None  # (grain pattern, picture, finished frame)

    def draw_step(self, prep: Prep) -> int:
        return 1

    # ------------------------------------------------------------ prepare
    def _view(self, name: Any, boxes: list[tuple[float, float, float, float]], default: str) -> tuple[float, float, float, float]:
        n = str(name or default)
        if n == "fit" or n not in VIEWS:
            return fit_view(boxes) if boxes else VIEWS["world"]
        return VIEWS[n]

    def _photo(self, scene: dict[str, Any], slot: str) -> tuple[Any, bool]:
        a = (scene.get("slots") or {}).get(slot) if isinstance(scene.get("slots"), dict) else None
        if not isinstance(a, dict) or not a.get("file") or a["file"] not in self.files:
            if not self.allow_missing:
                raise AssetMissing(scene)
            return None, True
        im = photo.open_photo(self.files[a["file"]], a.get("crop"))
        narrow = a.get("gate") == "small_only" or im.width < W
        return (im, narrow), False

    def prepare(self, scene: dict[str, Any], frames: int) -> Prep:
        spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
        kind = str(scene.get("kind") or "")
        prep = Prep(scene, kind, spec, max(1, frames), int(scene.get("chapter_no") or 1))
        if kind == "map_region":
            prep.regions = [r for r in (find_region(str(n)) for n in (spec.get("regions") or [])) if r]
            boxes = [bbox_of(r["rings"]) for r in prep.regions]
            a = self._view(spec.get("view_from"), boxes, "world")
            b = self._view(spec.get("view_to"), boxes, "fit")
            if prep.regions and spec.get("label"):
                lon = float(np.mean([r["label"][0] for r in prep.regions]))
                lat = float(np.mean([r["label"][1] for r in prep.regions]))
                prep.labels.append((str(spec["label"]), lon, lat))
        elif kind == "map_route":
            prep.stops = [s for s in (stop_of(x) for x in (spec.get("stops") or []) if isinstance(x, dict)) if s]
            boxes = [(lon, lat, lon, lat) for lat, lon, _ in prep.stops]
            a = self._view(spec.get("view_from"), boxes, "fit")
            b = self._view(spec.get("view_to"), boxes, "fit")
            prep.labels += [(lab, lon, lat) for lat, lon, lab in prep.stops if lab]
        else:
            a = b = VIEWS["world"]
        prep.mercator = max(a[2] - a[0], b[2] - b[0]) < MERCATOR_BELOW
        prep.view_a, prep.view_b = frame_view(a, prep.mercator), frame_view(b, prep.mercator)
        if kind in ("ai_picture", "ai_clip"):
            from .shared import load_ai

            prep.ai = load_ai(scene, self.files, dict(getattr(self, "footage_dirs", {}) or {}))
        if kind == "photo_full":
            got, miss = self._photo(scene, "main")
            prep.photos, prep.missing = [got], miss
        elif kind == "photo_pair":
            for slot in ("a", "b"):
                got, miss = self._photo(scene, slot)
                prep.photos.append(got)
                prep.missing = prep.missing or miss
        return prep

    # ------------------------------------------------------------ drawing the map
    def _shapes(self, mercator: bool, which: str = "countries") -> list[tuple[np.ndarray, tuple[float, float, float, float]]]:
        key = (0 if which == "countries" else 1, mercator)
        if key not in self._proj_cache:
            out = []
            for c in countries() if which == "countries" else states():
                for r in c["rings"]:
                    a = np.asarray(r, dtype=np.float64)
                    x, y = project(a[:, 0], a[:, 1], mercator)
                    p = np.stack([x, y], axis=1)
                    out.append((p, (float(p[:, 0].min()), float(p[:, 1].min()), float(p[:, 0].max()), float(p[:, 1].max()))))
            self._proj_cache[key] = out
        return self._proj_cache[key]

    @staticmethod
    def _to_px(p: np.ndarray, view: tuple[float, float, float, float]) -> np.ndarray:
        x0, y0, x1, y1 = view
        k = W * S / (x1 - x0)
        out = np.empty_like(p)
        out[:, 0] = (p[:, 0] - x0) * k
        out[:, 1] = (y1 - p[:, 1]) * k
        return out

    def _poly(self, d: ImageDraw.ImageDraw, p: np.ndarray, view: tuple[float, float, float, float], fill: Any, outline: Any, width: int, off: tuple[float, float] = (0.0, 0.0)) -> None:
        px = self._to_px(p, view)
        if off != (0.0, 0.0):
            px -= off
        # drop points closer than ~1.5 px to the last kept one (cheap level of detail)
        keep = np.ones(len(px), bool)
        if len(px) > 16:
            step = np.hypot(*(np.diff(px, axis=0).T))
            acc = 0.0
            for i, s_ in enumerate(step, start=1):
                acc += s_
                if acc < 3.0:
                    keep[i] = False
                else:
                    acc = 0.0
            keep[-1] = True
        flat = px[keep].ravel().tolist()  # x0, y0, x1, y1, … (Pillow takes a flat list; no tuple per point)
        if len(flat) >= 6:
            # Pillow's wide polygon outline paints a full-size mask per call; a fill plus a line is far cheaper.
            d.polygon(flat, fill=fill)
            if outline is not None and width > 0:
                d.line(flat + flat[:2], fill=outline, width=width)

    def _visible(self, bb: tuple[float, float, float, float], view: tuple[float, float, float, float]) -> bool:
        return not (bb[2] < view[0] or bb[0] > view[2] or bb[3] < view[1] or bb[1] > view[3])

    def map_base(self, view: tuple[float, float, float, float], mercator: bool) -> Image.Image:
        """The land and borders for a view at 1×: drawn at ×S and averaged down (smooth edges). A copy, safe to draw on."""
        key = (tuple(view), mercator)
        if self._base is None or self._base[0] != key:
            big = Image.new("RGB", (W * S, H * S), BG)
            d = ImageDraw.Draw(big)
            for p, bb in self._shapes(mercator):
                if self._visible(bb, view):
                    self._poly(d, p, view, LAND, BORDER, 2 * S if (view[2] - view[0]) < 120 else S)
            self._base = (key, big.reduce(S))
        return self._base[1].copy()

    def _highlight(self, img: Image.Image, regions: list[dict[str, Any]], view: tuple[float, float, float, float], mercator: bool, a: float) -> Image.Image:
        """Red at 70% with a soft glow over the 1× frame; the shape mask is drawn at ×2 and scaled down (smooth edges)."""
        if a <= 0 or not regions:
            return img
        shapes: list[np.ndarray] = []
        for r in regions:
            for ring in r["rings"]:
                arr = np.asarray(ring, dtype=np.float64)
                x, y = project(arr[:, 0], arr[:, 1], mercator)
                shapes.append(np.stack([x, y], axis=1))
        rims = [self._to_px(pr, view) / S for pr in shapes]
        # Work only on the part of the frame the regions and their glow cover (the glow fades out well inside 160 px).
        # The box sits on an 8 px grid so the quarter-size glow lines up exactly with the full-frame version.
        allp = np.concatenate(rims)
        x0 = max(0, int(np.floor((allp[:, 0].min() - 160) / 8)) * 8)
        y0 = max(0, int(np.floor((allp[:, 1].min() - 160) / 8)) * 8)
        x1 = min(W, int(np.ceil((allp[:, 0].max() + 160) / 8)) * 8)
        y1 = min(H, int(np.ceil((allp[:, 1].max() + 160) / 8)) * 8)
        if x1 <= x0 or y1 <= y0:
            return img
        w, h = x1 - x0, y1 - y0
        mask2 = Image.new("L", (w * S, h * S), 0)
        d = ImageDraw.Draw(mask2)
        for pr in shapes:
            self._poly(d, pr, view, 255, None, 0, (x0 * S, y0 * S))
        mask = mask2.resize((w, h), Image.BILINEAR)
        q = mask.resize((w // 4, h // 4), Image.BILINEAR).filter(ImageFilter.GaussianBlur(18 / 4 * S))
        glow = q.resize((w, h), Image.BILINEAR).point(lambda v: int(v * 0.55 * a))
        red = Image.new("RGB", (w, h), RED)
        part = Image.composite(red, img.crop((x0, y0, x1, y1)), glow)
        part = Image.composite(red, part, mask.point(lambda v: int(v * HIGHLIGHT_ALPHA * a)))
        img.paste(part, (x0, y0))
        d2 = ImageDraw.Draw(img)  # a thin lighter rim on top of the red
        for px in rims:
            d2.line([tuple(v) for v in px] + [tuple(px[0])], fill=(232, 120, 100), width=1)
        return img

    def label_xy(self, lon: float, lat: float, view: tuple[float, float, float, float], mercator: bool) -> tuple[float, float]:
        x, y = project(np.array([lon]), np.array([lat]), mercator)
        px = self._to_px(np.stack([x, y], axis=1), view)[0] / S
        return float(px[0]), float(px[1])

    def place_label(self, d: ImageDraw.ImageDraw, text: str, x: float, y: float, px: int, maxw: float = 640, dy: float = -34) -> tuple[float, float, float, float]:
        """Keeps a label inside the safe area (the label-fit check uses the same rule)."""
        s, size = fit(d, text.upper(), px, min(maxw, W - 2 * SAFE), True, min_px=14)
        w = d.textlength(s, font=font(size, True))
        cx = min(max(x, SAFE + w / 2), W - SAFE - w / 2)
        cy = min(max(y + dy, SAFE + size), H - SAFE - size)
        return small_caps(d, (cx, cy), s, size, LABEL, "mm", maxw)

    # ------------------------------------------------------------ frame
    def header(self, d: ImageDraw.ImageDraw, no: int) -> None:
        label = chapter_label(no, self.chapters.get(no, ""))
        s, px = fit(d, label.upper(), 30, 900, True)
        d.text((SAFE, 52), s, font=font(px, True), fill=DIM, anchor="lm")

    def source(self, d: ImageDraw.ImageDraw, spec: dict[str, Any], a: float = 1.0) -> None:
        line = str(spec.get("source_line") or "").strip()
        if line:
            s, px = fit(d, line if line.lower().startswith("source") else f"Source: {line}", 28, 1300)
            d.text((SAFE, H - 48), s, font=font(px), fill=tuple(int(BG[i] + (DIM[i] - BG[i]) * a) for i in range(3)), anchor="ls")

    def frame(self, prep: Prep, i: int) -> np.ndarray:
        t = i / FPS
        dur = prep.frames / FPS
        p = min(1.0, t / max(1e-6, dur))
        fn = {"map_region": self._f_region, "map_route": self._f_route, "photo_full": self._f_photo, "photo_pair": self._f_pair, "date_card": self._f_date, "quote_card": self._f_quote, "title_card": self._f_title}.get(prep.kind, self._f_fallback)
        img = self._f_ai(prep, t, dur) if prep.ai is not None else fn(prep, p, t)
        d = ImageDraw.Draw(img)
        self.source(d, prep.spec)
        self.header(d, prep.chapter_no)
        if t < 0.2:  # quick fade in from the background
            img = Image.blend(Image.new("RGB", (W, H), BG), img, min(1.0, (t + 1 / FPS) / 0.23))
        arr = np.asarray(img)
        k = (i // GRAIN_EVERY) % 4
        last = self._finished
        if last is not None and last[0] == k and np.array_equal(last[1], arr):  # a still moment: same finished frame
            return last[2]
        out = finish(arr, i)
        self._finished = (k, arr, out)
        return out

    def _f_region(self, prep: Prep, p: float, t: float) -> Image.Image:
        view = lerp_view(prep.view_a, prep.view_b, ease(p / 0.85))
        ha, a = ease((p - 0.1) / 0.3), ease((p - 0.3) / 0.2)
        key = (id(prep), tuple(view), ha, a > 0)
        if self._region is not None and self._region[0] == key:
            return self._region[1].copy()
        img = self.map_base(view, prep.mercator)
        img = self._highlight(img, prep.regions, view, prep.mercator, ha)
        d = ImageDraw.Draw(img)
        if a > 0:
            for text, lon, lat in prep.labels:
                x, y = self.label_xy(lon, lat, view, prep.mercator)
                self.place_label(d, text, x, y, 64, dy=0)
        self._region = (key, img.copy())
        return img

    def _route_px(self, prep: Prep, view: tuple[float, float, float, float]) -> list[tuple[float, float]]:
        pts = [self.label_xy(lon, lat, view, prep.mercator) for lat, lon, _ in prep.stops]
        out: list[tuple[float, float]] = []
        for k in range(len(pts) - 1):  # each leg a gentle arc
            (x0, y0), (x1, y1) = pts[k], pts[k + 1]
            mx, my = (x0 + x1) / 2, (y0 + y1) / 2
            nx, ny = -(y1 - y0), x1 - x0
            n = math.hypot(nx, ny) or 1.0
            bend = 0.12 * math.hypot(x1 - x0, y1 - y0)
            cx, cy = mx + nx / n * bend * (-1 if ny > 0 else 1), my + ny / n * bend * (-1 if ny > 0 else 1)
            for j in range(24 if k == 0 else 1, 25) if k else range(0, 25):
                u = j / 24
                out.append(((1 - u) ** 2 * x0 + 2 * (1 - u) * u * cx + u * u * x1, (1 - u) ** 2 * y0 + 2 * (1 - u) * u * cy + u * u * y1))
        return out or pts

    def _f_route(self, prep: Prep, p: float, t: float) -> Image.Image:
        view = lerp_view(prep.view_a, prep.view_b, ease(p / 0.85))
        img = self.map_base(view, prep.mercator)
        if len(prep.stops) < 2:
            return img
        path = self._route_px(prep, view)
        seglen = [math.hypot(path[k + 1][0] - path[k][0], path[k + 1][1] - path[k][1]) for k in range(len(path) - 1)]
        total = sum(seglen) or 1.0
        r = ease((p - 0.1) / 0.75)
        want = r * total
        drawn = [path[0]]
        acc = 0.0
        for k, L in enumerate(seglen):
            if acc + L <= want:
                drawn.append(path[k + 1])
                acc += L
            else:
                u = (want - acc) / L if L else 0
                drawn.append((path[k][0] + (path[k + 1][0] - path[k][0]) * u, path[k][1] + (path[k + 1][1] - path[k][1]) * u))
                break
        img = glow_over(img, _box(drawn, 64), lambda g, dx, dy: g.line([(x + dx, y + dy) for x, y in drawn], fill=255, width=14, joint="curve"), 8, RED, 0.5)
        d = ImageDraw.Draw(img)
        if len(drawn) > 1:
            d.line(drawn, fill=RED, width=6, joint="curve")
        hx, hy = drawn[-1]
        if r < 1:
            img = glow_over(img, _box([(hx, hy)], 64), lambda g, dx, dy: g.ellipse([hx + dx - 18, hy + dy - 18, hx + dx + 18, hy + dy + 18], fill=255), 9, (255, 214, 200))
            d = ImageDraw.Draw(img)
            d.ellipse([hx - 6, hy - 6, hx + 6, hy + 6], fill=(255, 240, 232))
        # stops appear as the head passes them
        cum = [0.0]
        stop_px = [self.label_xy(lon, lat, view, prep.mercator) for lat, lon, _ in prep.stops]
        for k in range(1, len(stop_px)):
            cum.append(cum[-1] + math.hypot(stop_px[k][0] - stop_px[k - 1][0], stop_px[k][1] - stop_px[k - 1][1]))
        straight = cum[-1] or 1.0
        for k, ((x, y), (_, _, lab)) in enumerate(zip(stop_px, prep.stops)):
            if k and want / total < cum[k] / straight - 1e-6:
                continue
            d.ellipse([x - 9, y - 9, x + 9, y + 9], fill=BG, outline=RED, width=4)
            if lab:
                self.place_label(d, lab, x, y, 40, dy=-36)
        return img

    def _photo_frame(self, got: Any, p: float, box: tuple[int, int, int, int] | None = None, move: str = "push_in") -> Image.Image:
        if got is None:
            img = Image.new("RGB", (W, H), BG)
            d = ImageDraw.Draw(img)
            x0, y0, x1, y1 = box or (360, 180, 1560, 900)
            d.rectangle([x0, y0, x1, y1], fill=LAND, outline=BORDER, width=3)
            return img
        im, narrow = got
        if box is None and not narrow:
            hit = self._covers.get(id(im))
            if hit is None or hit[0] is not im:  # scaled once per photo, not once per frame
                hit = self._covers[id(im)] = (im, photo.cover(im, PUSH))
            arr = hit[1]
            mv = move if move in ("push_in", "pull_out", "pan_left", "pan_right") else "push_in"
            if mv in ("pan_left", "pan_right"):
                f = photo.full_frame(arr, p * 10.0, 10.0, mv)
            else:
                h, w = arr.shape[:2]
                k = p if mv == "push_in" else 1 - p
                z = max(W / w, H / h) * (1 + PUSH * k)
                m = np.float32([[z, 0, W / 2 - z * w / 2], [0, z, H / 2 - z * h / 2]])
                f = cv2.warpAffine(arr, m, (W, H), flags=cv2.INTER_AREA if z < 1 else cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            return Image.fromarray(np.clip(f + 0.5, 0, 255).astype(np.uint8))
        # Narrow photo (rule 18) or a pair: framed, smaller, never blown up past its own size.
        img = Image.new("RGB", (W, H), BG)
        x0, y0, x1, y1 = box or (260, 120, 1660, 900)
        rgb = im.convert("RGB")
        k = min((x1 - x0) / rgb.width, (y1 - y0) / rgb.height, 1.0 if narrow else 9.0) * (1 + PUSH * p)
        sm = rgb.resize((max(1, int(rgb.width * k)), max(1, int(rgb.height * k))), Image.LANCZOS)
        cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
        img.paste(sm, (cx - sm.width // 2, cy - sm.height // 2))
        ImageDraw.Draw(img).rectangle([cx - sm.width // 2 - 2, cy - sm.height // 2 - 2, cx + sm.width // 2 + 1, cy + sm.height // 2 + 1], outline=BORDER, width=2)
        return img

    def _gradient_caption(self, img: Image.Image, text: str, x: float = SAFE, maxw: float = W - 2 * SAFE) -> None:
        if not text:
            return
        img.paste(BG, (0, H - 360), caption_shade())
        d = ImageDraw.Draw(img)
        lines, px = wrap(d, text, 56, maxw, 2, bold=True)
        for k, ln in enumerate(lines):
            d.text((x, H - 150 - (len(lines) - 1 - k) * (px + 6)), ln, font=font(px, True), fill=LABEL, anchor="ls")

    def _f_photo(self, prep: Prep, p: float, t: float) -> Image.Image:
        img = self._photo_frame(prep.photos[0] if prep.photos else None, p, None, str(prep.spec.get("move") or "push_in"))
        self._gradient_caption(img, str(prep.spec.get("caption") or ""))
        return img

    def _f_pair(self, prep: Prep, p: float, t: float) -> Image.Image:
        img = Image.new("RGB", (W, H), BG)
        for k, box in enumerate(((80, 140, 940, 860), (980, 140, 1840, 860))):
            got = prep.photos[k] if k < len(prep.photos) else None
            part = self._photo_frame(got, p, box)
            img.paste(part.crop(box), box[:2])
        self._gradient_caption(img, str(prep.spec.get("caption") or ""))
        return img

    def _rule(self, d: ImageDraw.ImageDraw, y: float, a: float, w: float = 220) -> None:
        if a > 0:
            d.line([(960 - w * a / 2, y), (960 + w * a / 2, y)], fill=RED, width=4)

    def _f_date(self, prep: Prep, p: float, t: float) -> Image.Image:
        img = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(img)
        a = ease(p / 0.25)
        big, px = fit(d, str(prep.spec.get("date") or ""), 300, 1600, True)
        col = tuple(int(BG[i] + (LABEL[i] - BG[i]) * a) for i in range(3))
        d.text((960, 470), big, font=font(px, True), fill=col, anchor="mm")
        self._rule(d, 640, ease((p - 0.1) / 0.3))
        line = str(prep.spec.get("label") or "")
        if line:
            lines, lp = wrap(d, line, 52, 1500, 2)
            for k, ln in enumerate(lines):
                d.text((960, 720 + k * (lp + 10)), ln, font=font(lp), fill=tuple(int(BG[i] + (DIM[i] - BG[i]) * ease((p - 0.2) / 0.3)) for i in range(3)), anchor="mm")
        return img

    def _f_quote(self, prep: Prep, p: float, t: float) -> Image.Image:
        img = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(img)
        a = ease(p / 0.25)
        lines, px = wrap(d, "“" + str(prep.spec.get("quote") or "") + "”", 76, 1500, 5)
        lh = int(px * 1.22)
        y0 = 500 - (len(lines) - 1) * lh / 2
        col = tuple(int(BG[i] + (LABEL[i] - BG[i]) * a) for i in range(3))
        for k, ln in enumerate(lines):
            d.text((960, y0 + k * lh), ln, font=font(px), fill=col, anchor="mm")
        self._rule(d, y0 + len(lines) * lh + 10, ease((p - 0.1) / 0.3))
        src = str(prep.spec.get("source") or "")
        if src:
            s, sp = fit(d, "— " + src, 40, 1500)
            d.text((960, y0 + len(lines) * lh + 70), s, font=font(sp), fill=DIM, anchor="mm")
        return img

    def _f_title(self, prep: Prep, p: float, t: float) -> Image.Image:
        img = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(img)
        a = ease(p / 0.25)
        big, px = fit(d, str(prep.spec.get("big") or "").upper(), 150, 1700, True)
        d.text((960, 500), big, font=font(px, True), fill=tuple(int(BG[i] + (LABEL[i] - BG[i]) * a) for i in range(3)), anchor="mm")
        self._rule(d, 600, ease((p - 0.1) / 0.3), 300)
        sub = str(prep.spec.get("sub") or "")
        if sub:
            s, sp = fit(d, sub, 54, 1600)
            d.text((960, 680), s, font=font(sp), fill=DIM, anchor="mm")
        return img

    def _f_ai(self, prep: Prep, t: float, dur: float) -> Image.Image:
        """An AI picture / clip full screen (Phase 11), with the scene's caption on the dark gradient."""
        from .shared import ai_frame

        img = Image.fromarray(np.clip(ai_frame(prep.ai, t, dur) + 0.5, 0, 255).astype(np.uint8))
        self._gradient_caption(img, str(prep.spec.get("caption") or ""))
        return img

    def _f_fallback(self, prep: Prep, p: float, t: float) -> Image.Image:
        """An AI picture / clip not painted yet, and unknown kinds: a quiet dark frame with the scene's own text."""
        img = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(img)
        d.rectangle([360, 180, 1560, 900], fill=LAND, outline=BORDER, width=3)
        texts = [str(x.get("text")) for x in (prep.spec.get("text") or []) if isinstance(x, dict) and x.get("text")]
        if texts:
            s, px = fit(d, texts[0], 80, 1100, True)
            d.text((960, 540), s, font=font(px, True), fill=LABEL, anchor="mm")
        return img


def label_problems(scene: dict[str, Any], engine: MapsEngine | None = None) -> list[str]:
    """Map labels that would not fit on screen at the scene's end view (the 'map labels fit' check).

    A label fits when, at its full size or shrunk no further than 60% of it, it stays inside the safe area at its place.
    Region and place names the map cannot find are reported too, so the team can fix the spelling.
    """
    from ...render.engines import Project

    eng = engine or MapsEngine(Project("maps"))
    spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
    kind = str(scene.get("kind") or "")
    out: list[str] = []
    if kind == "map_region":
        for n in spec.get("regions") or []:
            if not find_region(str(n)):
                out.append(f"“{n}” is not on the map")
    if kind == "map_route":
        for s in spec.get("stops") or []:
            if isinstance(s, dict) and stop_of(s) is None:
                out.append(f"“{s.get('place') or '?'}” is not in the place list")
    if kind not in ("map_region", "map_route"):
        return out
    prep = eng.prepare({**scene, "spec": spec}, 60)
    d = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    for text, lon, lat in prep.labels:
        px = 64 if kind == "map_region" else 40
        maxw = min(640, W - 2 * SAFE)
        size = px
        while size > px * 0.6 and d.textlength(text.upper(), font=font(size, True)) > maxw:
            size -= 1
        if d.textlength(text.upper(), font=font(size, True)) > maxw:
            out.append(f"“{text}” is too long for the map")
            continue
        x, y = eng.label_xy(lon, lat, prep.view_b, prep.mercator)
        if not (-W * 0.05 <= x <= W * 1.05 and -H * 0.05 <= y <= H * 1.05):
            out.append(f"“{text}” is off the map at the end view")
    return out

