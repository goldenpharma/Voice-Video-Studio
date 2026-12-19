"""Phase A6 — thumb.make (CPU, free): the three A/B/C thumbnails of an automatic video.

Owner rule change (15/12/2026, CLAUDE.md rule 13 / roadmap G7): in an automatic run the studio draws the 3 thumbnails
itself from the video's own real photos plus 2–4 big words, in the channel's look. Drawn with Pillow only — never an
AI picture (rule 2: real photos for real products) and never an "AI" label (rule 3). The owner can still upload his
own ChatGPT/Gemini thumbnails, which replace these.

Three clearly different layouts, so YouTube's A/B test learns something:
  A "split"  — photo on the left, the words big on a plain panel on the right, accent bar under them.
  B "banner" — the photo full-bleed, the words on a solid banner along the bottom.
  C "duo"    — two photos side by side, the words in an accent box across the middle.

Each is exactly 1280 × 720 JPEG, under YouTube's 2 MB limit. The words are wrapped and shrunk until every line fits
its panel; the smallest size allowed keeps them readable at YouTube's 246-px browse size.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageOps

from ..common.errors import JobError
from ..render.canvas import INK, PAPER, RED, BLUE, WHITE, font, text_width

W, H = 1280, 720
MAX_BYTES = 2 * 1024 * 1024
# 2–4 big words; at least 64 px tall at 1280 wide (≈ 12 px at YouTube's 246-px browse size).
MIN_WORDS, MAX_WORDS = 2, 4
MIN_TEXT_PX = 64
FLOOR_TEXT_PX = 36
SLOTS = ("A", "B", "C")
LAYOUTS = {"A": "split", "B": "banner", "C": "duo"}

# The channel's look. Doodle channels use the doodle palette (CLAUDE.md rule 17): paper, ink and one red accent.
LOOKS: dict[str, dict[str, Any]] = {
    "doodle": {"bg": PAPER, "text": INK, "accent": RED, "on_accent": WHITE, "font": "marker"},
    "painted": {"bg": (245, 238, 225), "text": INK, "accent": RED, "on_accent": WHITE, "font": "barlow_bold"},
    "maps": {"bg": (236, 232, 220), "text": INK, "accent": BLUE, "on_accent": WHITE, "font": "barlow_bold"},
    "cards": {"bg": INK, "text": WHITE, "accent": RED, "on_accent": WHITE, "font": "barlow_bold"},
}


def clean_words(raw: str) -> list[str]:
    """2–4 words, upper case. Fewer than 2 are kept as they are (the app always sends at least two)."""
    words = [w for w in str(raw or "").replace("\n", " ").split() if w.strip()]
    return [w.upper() for w in words[:MAX_WORDS]]


def accent_index(words: list[str]) -> int:
    """The word drawn in the accent colour: the first one with a digit (a year, a count), else the last."""
    for i, w in enumerate(words):
        if any(ch.isdigit() for ch in w):
            return i
    return len(words) - 1


def ink_width(txt: str, fname: str, size: int) -> float:
    """Width including the ink that hangs past the advance (the marker face leans right)."""
    f = font(fname, size)
    adv = text_width(txt, fname, size)
    if not hasattr(f, "getbbox") or not txt:
        return adv
    x0, _, x1, _ = f.getbbox(txt)
    return max(adv, x1) - min(0, x0)


def fit_lines(words: list[str], fname: str, box_w: int, box_h: int, start: int = 200, line_gap: float = 1.05) -> tuple[list[list[int]], int]:
    """Splits the words into 1–3 lines (word indexes) and the largest size at which all lines fit the box.

    Tries every split into up to 3 lines and keeps the one that allows the biggest type. Normal titles fit at
    MIN_TEXT_PX or more; a very long single word may go down to FLOOR_TEXT_PX so it still fits its panel."""
    n = len(words)
    splits: list[list[list[int]]] = [[list(range(n))]]
    for a in range(1, n):
        splits.append([list(range(a)), list(range(a, n))])
        for b in range(a + 1, n):
            splits.append([list(range(a)), list(range(a, b)), list(range(b, n))])

    def fits(lines: list[list[int]], size: int) -> bool:
        widest = max(ink_width(" ".join(words[i] for i in line), fname, size) for line in lines)
        return widest <= box_w and len(lines) * size * line_gap <= box_h

    best: tuple[list[list[int]], int] | None = None
    for lines in splits:
        size = start
        while size >= FLOOR_TEXT_PX and not fits(lines, size):
            size -= 2
        if size >= FLOOR_TEXT_PX and (best is None or size > best[1]):
            best = (lines, size)
    return best if best is not None else ([[i] for i in range(n)][:3] if n <= 3 else splits[-1], FLOOR_TEXT_PX)


def draw_words(im: Image.Image, words: list[str], box: tuple[int, int, int, int], fname: str, colour: tuple[int, int, int], accent: tuple[int, int, int] | None, align: str = "center") -> dict[str, Any]:
    """Draws the words inside `box` (x0, y0, x1, y1) as big as they fit. Returns the size and the ink's real bounds."""
    x0, y0, x1, y1 = box
    lines, size = fit_lines(words, fname, x1 - x0, y1 - y0)
    f = font(fname, size)
    d = ImageDraw.Draw(im)
    hi = accent_index(words) if accent is not None else -1
    line_h = size * 1.05
    top = y0 + ((y1 - y0) - line_h * len(lines)) / 2
    space = text_width(" ", fname, size)
    bounds = [W, H, 0, 0]
    for k, line in enumerate(lines):
        widths = [text_width(words[i], fname, size) for i in line]
        total = ink_width(" ".join(words[i] for i in line), fname, size)
        x = x0 if align == "left" else x0 + ((x1 - x0) - total) / 2
        cy = top + line_h * k + line_h / 2
        for i, wpx in zip(line, widths):
            d.text((x, cy), words[i], font=f, fill=(accent if i == hi else colour), anchor="lm")
            bb = d.textbbox((x, cy), words[i], font=f, anchor="lm")
            bounds = [min(bounds[0], bb[0]), min(bounds[1], bb[1]), max(bounds[2], bb[2]), max(bounds[3], bb[3])]
            x += wpx + space
    return {"size": size, "lines": len(lines), "bounds": [int(round(v)) for v in bounds], "box": list(box)}


def photo_fill(photo: Image.Image | None, size: tuple[int, int], centering: tuple[float, float], look: dict[str, Any]) -> Image.Image:
    """The photo cropped to fill `size` (never stretched). Without a photo: a plain tinted panel, never a made-up picture."""
    if photo is None:
        bg = look["bg"]
        tint = tuple(int(c * 0.88) for c in bg) if sum(bg) > 300 else tuple(min(255, int(c + 40)) for c in bg)
        return Image.new("RGB", size, tint)  # type: ignore[arg-type]
    return ImageOps.fit(photo, size, Image.Resampling.LANCZOS, centering=centering)


def layout_split(photos: list[Image.Image], words: list[str], look: dict[str, Any]) -> tuple[Image.Image, dict[str, Any]]:
    im = Image.new("RGB", (W, H), look["bg"])
    pw = 700
    im.paste(photo_fill(photos[0] if photos else None, (pw, H), (0.5, 0.45), look), (0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([pw, 0, pw + 10, H], fill=look["accent"])
    box = (pw + 50, 70, W - 40, H - 130)
    text = draw_words(im, words, box, look["font"], look["text"], look["accent"])
    by = min(H - 70, text["bounds"][3] + 30)
    d.rectangle([pw + 50, by, W - 40, by + 16], fill=look["accent"])
    return im, text


def layout_banner(photos: list[Image.Image], words: list[str], look: dict[str, Any]) -> tuple[Image.Image, dict[str, Any]]:
    photo = photos[1] if len(photos) > 1 else (photos[0] if photos else None)
    im = photo_fill(photo, (W, H), (0.5, 0.35), look).convert("RGB")
    d = ImageDraw.Draw(im)
    band_top = H - 250
    d.rectangle([0, band_top, W, H], fill=INK if look["bg"] != INK else (10, 10, 12))
    d.rectangle([0, band_top - 14, W, band_top], fill=look["accent"])
    text = draw_words(im, words, (50, band_top + 20, W - 50, H - 20), look["font"], WHITE, look["accent"] if look["accent"] != INK else None)
    return im, text


def layout_duo(photos: list[Image.Image], words: list[str], look: dict[str, Any]) -> tuple[Image.Image, dict[str, Any]]:
    im = Image.new("RGB", (W, H), look["bg"])
    if len(photos) >= 3:
        left, right = photos[2], photos[0]
    elif len(photos) == 2:
        left, right = photos[1], photos[0]
    else:
        left = right = photos[0] if photos else None
    half = W // 2
    im.paste(photo_fill(left, (half - 6, H), (0.2, 0.5), look), (0, 0))
    im.paste(photo_fill(right, (half - 6, H), (0.8, 0.5), look), (half + 6, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([half - 6, 0, half + 6, H], fill=look["bg"])
    bx0, by0, bx1, by1 = 110, 210, W - 110, H - 210
    d.rectangle([bx0 + 12, by0 + 12, bx1 + 12, by1 + 12], fill=INK if look["accent"] != INK else (10, 10, 12))
    d.rectangle([bx0, by0, bx1, by1], fill=look["accent"])
    text = draw_words(im, words, (bx0 + 40, by0 + 16, bx1 - 40, by1 - 16), look["font"], look["on_accent"], None)
    return im, text


DRAW = {"split": layout_split, "banner": layout_banner, "duo": layout_duo}


def make_thumbnail(slot: str, photos: list[Image.Image], words: list[str], look_name: str) -> tuple[Image.Image, dict[str, Any]]:
    look = LOOKS.get(look_name, LOOKS["doodle"])
    layout = LAYOUTS[slot]
    im, text = DRAW[layout](photos, words, look)
    return im.convert("RGB"), {**text, "layout": layout}


def save_jpeg(im: Image.Image, path: Path) -> int:
    """JPEG under YouTube's 2 MB limit (quality stepped down if ever needed)."""
    for q in (90, 82, 74, 66):
        im.save(path, "JPEG", quality=q, optimize=True)
        if path.stat().st_size <= MAX_BYTES:
            break
    return path.stat().st_size


def _load(path: Path) -> Image.Image | None:
    try:
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im)
            return im.convert("RGB")
    except (OSError, ValueError):
        return None


def thumb_make(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    variants = data.get("variants")
    if not isinstance(variants, list) or not variants:
        raise JobError("bad_input", "no words for the thumbnails")
    by_slot = {str(v.get("slot")): clean_words(str(v.get("words") or "")) for v in variants if isinstance(v, dict)}
    slots = [s for s in SLOTS if by_slot.get(s)]
    if not slots:
        raise JobError("bad_input", "no words for the thumbnails")
    look = str(data.get("look") or "doodle")
    urls = data.get("file_urls") or {}
    photos: list[Image.Image] = []
    names = sorted((k for k in urls if str(k).startswith("photo_")), key=lambda k: str(k))
    for k, name in enumerate(names):
        ctx.progress(5 + 25 * k / max(1, len(names)), "Fetching the video's photos", force=True)
        try:
            local = Path(ctx.download(str(urls[name]), f"{name}.img"))
        except JobError:
            continue  # a photo deleted by the cleanup: draw with the others
        im = _load(local)
        if im is not None:
            photos.append(im)
    out: list[dict[str, Any]] = []
    for k, slot in enumerate(slots):
        ctx.progress(35 + 55 * k / len(slots), f"Drawing thumbnail {slot}", force=True)
        im, text = make_thumbnail(slot, photos, by_slot[slot], look)
        p = Path(ctx.scratch) / f"thumb-{slot}.jpg"
        size = save_jpeg(im, p)
        path = ctx.upload(p, "thumbnail", "image/jpeg")
        out.append({"slot": slot, "path": path, "width": W, "height": H, "bytes": size, "format": "jpeg", "words": " ".join(by_slot[slot]), "layout": text["layout"], "text_px": text["size"]})
    ctx.progress(95, "Thumbnails drawn")
    return {"thumbnails": out, "photos_used": len(photos)}
