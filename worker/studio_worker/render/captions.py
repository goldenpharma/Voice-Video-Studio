"""Caption drawing shared by every video engine (Phase 5 preview now; doodle, cards, maps and Shorts later).

A caption style is data (studio.caption_styles.config): font, sizes, colours, outline, box, position, words per
cue, highlight. `draw` puts one cue on one frame at time t. Modes:
- line:       the whole cue at once (Clean bar, Big outline);
- pop:        2–4 words at a time, the word being said in the highlight colour (Bold pop, red #D03F2D);
- typewriter: the line types on as it is said.
"""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from PIL import Image, ImageColor, ImageDraw, ImageFont

from ..align.srt import Cue, make_cues
from ..common.errors import JobError

BASE_W = 1920
PAPER = (250, 249, 246)  # rule 17 paper background
FONT_DIRS = ("/usr/share/fonts/opentype/inter", "/usr/share/fonts/truetype/inter", "/usr/share/fonts")
FALLBACKS = ("DejaVuSans-Bold.ttf", "NotoSans-Bold.ttf", "FreeSansBold.ttf")
SIZES = ("S", "M", "L")
POSITIONS = ("bottom", "middle", "top")


@lru_cache(maxsize=64)
def _font_file(name: str) -> str | None:
    for d in FONT_DIRS:
        root = Path(d)
        if not root.exists():
            continue
        for ext in (".otf", ".ttf"):
            hit = next(iter(root.rglob(f"{name}{ext}")), None)
            if hit:
                return str(hit)
    for fb in FALLBACKS:
        hit = next(iter(Path("/usr/share/fonts").rglob(fb)), None) if Path("/usr/share/fonts").exists() else None
        if hit:
            return str(hit)
    return None


@lru_cache(maxsize=64)
def font(name: str, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    path = _font_file(name)
    if path:
        return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)


def _rgb(value: Any, default: str = "#FFFFFF") -> tuple[int, int, int]:
    try:
        c = ImageColor.getrgb(str(value or default))
    except ValueError:
        c = ImageColor.getrgb(default)
    return (c[0], c[1], c[2])


@dataclass
class CaptionStyle:
    mode: str = "line"
    font: str = "Inter-SemiBold"
    size: int = 50
    color: tuple[int, int, int] = (255, 255, 255)
    highlight: tuple[int, int, int] | None = None
    outline: tuple[tuple[int, int, int], int] | None = None
    box: dict[str, Any] | None = None
    position: str = "bottom"
    lift: float = 0.0
    words_per_cue: int = 8
    max_lines: int = 2
    uppercase: bool = False
    # Sizes are given for a frame this wide (1920 for the long videos; Shorts draw at 1080 wide so captions are big).
    ref_width: int = BASE_W
    # The block's vertical centre as a share of the height (Shorts: lower third, y = 1,300 of 1,920); None = position.
    center_y: float | None = None

    @classmethod
    def from_config(cls, config: dict[str, Any] | None, options: dict[str, Any] | None = None) -> "CaptionStyle":
        c = dict(config or {})
        o = dict(options or {})
        mode = c.get("mode") if c.get("mode") in ("line", "pop", "typewriter") else "line"
        sizes = c.get("sizes") if isinstance(c.get("sizes"), dict) else {}
        size_key = o.get("size") if o.get("size") in SIZES else "M"
        size = int(sizes.get(size_key) or c.get("size") or 50)
        position = o.get("position") if o.get("position") in POSITIONS else (c.get("position") if c.get("position") in POSITIONS else "bottom")
        words = int(c.get("words_per_cue") or 8)
        if o.get("max_words") is not None:
            try:
                words = min(words, max(2, min(8, int(o["max_words"])))) if mode == "pop" else max(2, min(8, int(o["max_words"])))
            except (TypeError, ValueError):
                pass
        if mode == "pop":
            words = max(2, min(4, words))
        out = c.get("outline") if isinstance(c.get("outline"), dict) else None
        return cls(
            mode=mode,
            font=str(c.get("font") or "Inter-SemiBold"),
            size=max(16, min(160, size)),
            color=_rgb(c.get("color"), "#FFFFFF"),
            highlight=_rgb(c["highlight"]) if c.get("highlight") else None,
            outline=(_rgb(out.get("color"), "#000000"), int(out.get("width") or 4)) if out else None,
            box=c.get("box") if isinstance(c.get("box"), dict) else None,
            position=str(position),
            lift=float(c.get("lift") or 0.0),
            words_per_cue=words,
            max_lines=max(1, min(3, int(c.get("max_lines") or 2))),
            uppercase=bool(c.get("uppercase")),
        )


def _wrap(draw: ImageDraw.ImageDraw, words: list[str], f: Any, max_w: float, max_lines: int) -> list[list[int]] | None:
    """Word indexes per line, or None if it does not fit in max_lines."""
    lines: list[list[int]] = [[]]
    for i, w in enumerate(words):
        trial = " ".join(words[j] for j in lines[-1] + [i])
        if lines[-1] and draw.textlength(trial, font=f) > max_w:
            lines.append([i])
        else:
            lines[-1].append(i)
    return lines if len(lines) <= max_lines else None


def draw(img: Image.Image, cue: Cue, t: float, style: CaptionStyle) -> Image.Image:
    """Draws one cue on the frame (RGB) for time t (same clock as the cue). Returns the frame."""
    base = img.convert("RGBA")
    base.alpha_composite(layer(img.size, cue, t, style))
    return base.convert("RGB")


def layer(size: tuple[int, int], cue: Cue, t: float, style: CaptionStyle) -> Image.Image:
    """The caption alone on a transparent picture (RGBA) of `size`, for time t."""
    W, H = size
    scale = W / max(1, style.ref_width)
    words = [str(w["w"]).upper() if style.uppercase else str(w["w"]) for w in cue.words]
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    if not words:
        return out
    d = ImageDraw.Draw(out)
    size = int(style.size * scale)
    max_w = W * 0.84
    lines = None
    while size > 10:
        f = font(style.font, size)
        lines = _wrap(d, words, f, max_w, style.max_lines)
        if lines:
            break
        size = int(size * 0.9)
    f = font(style.font, max(10, size))
    if not lines:
        lines = [list(range(len(words)))]
    space = d.textlength(" ", font=f)
    asc, desc = f.getmetrics() if hasattr(f, "getmetrics") else (size, size // 4)
    line_h = int((asc + desc) * 1.12)
    block_h = line_h * len(lines)
    if style.center_y is not None:
        top = int(H * style.center_y - block_h / 2)
    elif style.position == "top":
        top = int(H * 0.08)
    elif style.position == "middle":
        top = int(H / 2 - block_h / 2)
    else:
        top = int(H * (1 - 0.09 - style.lift) - block_h)

    # Which words show, and which one is being said.
    current = 0
    for k, w in enumerate(cue.words):
        if t >= float(w["s"]):
            current = k
    shown_chars: dict[int, int] = {}
    if style.mode == "typewriter":
        for k, w in enumerate(cue.words):
            s, e = float(w["s"]), max(float(w["s"]) + 0.05, float(w["e"]))
            if t >= e:
                shown_chars[k] = len(words[k])
            elif t >= s:
                shown_chars[k] = max(1, int(len(words[k]) * (t - s) / (e - s)))
            else:
                shown_chars[k] = 0

    widths = [d.textlength(" ".join(words[i] for i in ln), font=f) for ln in lines]
    if style.box:
        pad_x = int(float(style.box.get("pad_x", 24)) * scale)
        pad_y = int(float(style.box.get("pad_y", 12)) * scale)
        bw = max(widths)
        x0 = int((W - bw) / 2) - pad_x
        alpha = int(255 * max(0.0, min(1.0, float(style.box.get("opacity", 0.6)))))
        d.rounded_rectangle(
            [x0, top - pad_y, x0 + int(bw) + 2 * pad_x, top + block_h + pad_y],
            radius=int(float(style.box.get("radius", 14)) * scale),
            fill=(*_rgb(style.box.get("color"), "#18181C"), alpha),
        )
    stroke = int(style.outline[1] * scale) if style.outline else 0
    for li, ln in enumerate(lines):
        x = (W - widths[li]) / 2
        y = top + li * line_h
        for i in ln:
            text = words[i]
            if style.mode == "typewriter":
                text = text[: shown_chars.get(i, 0)]
            colour = style.color
            if style.mode == "pop" and style.highlight and i == current:
                colour = style.highlight
            if text:
                d.text(
                    (x, y),
                    text,
                    font=f,
                    fill=(*colour, 255),
                    stroke_width=stroke,
                    stroke_fill=(*style.outline[0], 255) if style.outline else None,
                )
            x += d.textlength(words[i], font=f) + space
    return out


def active_cue(cues: list[Cue], t: float) -> Cue | None:
    for c in cues:
        if c.start <= t < c.end:
            return c
    return None


def render_preview(
    words: list[dict[str, Any]],
    audio_path: str | Path,
    t0: float,
    seconds: float,
    style: CaptionStyle,
    out_path: str | Path,
    size: tuple[int, int] = (1920, 1080),
    fps: int = 30,
    background: tuple[int, int, int] = PAPER,
) -> Path:
    """A short MP4: plain background, the voice from t0, captions drawn in the chosen style."""
    window = [{**w, "s": float(w["s"]) - t0, "e": float(w["e"]) - t0} for w in words if t0 - 0.01 <= float(w["s"]) < t0 + seconds]
    cues = make_cues(window, max_words=style.words_per_cue, duration=seconds)
    W, H = size
    blank = Image.new("RGB", size, background)
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "pipe:0",
        "-ss", f"{max(0.0, t0):.3f}", "-t", f"{seconds:.3f}", "-i", str(audio_path),
        "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-shortest", str(out_path),
    ]
    try:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    except FileNotFoundError as exc:  # pragma: no cover
        raise JobError("job_error", "ffmpeg missing") from exc
    assert proc.stdin is not None
    last_key: tuple[Any, ...] | None = None
    last_bytes = blank.tobytes()
    frames = int(round(seconds * fps))
    try:
        for n in range(frames):
            t = n / fps
            cue = active_cue(cues, t)
            if cue is None:
                key: tuple[Any, ...] = ("none",)
            elif style.mode == "line":
                key = ("cue", cue.start)
            else:
                key = ("cue", cue.start, n)
            if key != last_key:
                last_bytes = blank.tobytes() if cue is None else draw(blank.copy(), cue, t, style).tobytes()
                last_key = key
            proc.stdin.write(last_bytes)
        proc.stdin.close()
    except BrokenPipeError:
        pass
    err = proc.stderr.read().decode("utf-8", "replace") if proc.stderr else ""
    if proc.wait() != 0:
        raise JobError("render_failed", err[-200:])
    return Path(out_path)


# ---------------------------------------------------------------- burned-in captions over a finished picture


def caption_states(cues: list[Cue], style: CaptionStyle, duration: float) -> list[tuple[float, float, Cue | None, float]]:
    """(start, end, cue or None, draw time) intervals covering 0..duration. A line caption is one picture; Bold pop and
    Typewriter change at every word (Typewriter also half-way through each word)."""
    marks: list[tuple[float, Cue | None, float]] = []
    pos = 0.0
    for c in cues:
        a, b = max(pos, c.start), min(duration, c.end)
        if b <= a:
            continue
        if a > pos:
            marks.append((pos, None, pos))
        times = [a]
        if style.mode != "line":
            for w in c.words:
                s, e = float(w["s"]), float(w["e"])
                if a < s < b:
                    times.append(s)
                if style.mode == "typewriter" and a < (s + e) / 2 < b:
                    times.append((s + e) / 2)
        for t in sorted(set(times)):
            marks.append((t, c, t + 0.001))
        pos = b
    if pos < duration:
        marks.append((pos, None, pos))
    out: list[tuple[float, float, Cue | None, float]] = []
    for k, (t, c, at) in enumerate(marks):
        end = marks[k + 1][0] if k + 1 < len(marks) else duration
        if end > t:
            out.append((t, end, c, at))
    return out


def burn(video: str | Path, words: list[dict[str, Any]], style: CaptionStyle, out_path: str | Path, fps: float, duration: float, work: str | Path) -> Path:
    """Draws the captions over a finished picture (video only) in one pass: each caption state is one transparent PNG,
    played as a timed image list and overlaid. Words are {w, s, e, i?, new_cue?} on the picture's clock."""
    from ..render.encode import durations

    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", str(video)], capture_output=True, check=False)
    try:
        w, h = (int(x) for x in probe.stdout.decode().strip().split(",")[:2])
    except ValueError as exc:
        raise JobError("render_failed", "could not read the picture size") from exc
    cues = make_cues(words, max_words=style.words_per_cue, duration=duration)
    states = caption_states(cues, style, duration)
    blank = work / "cap_blank.png"
    Image.new("RGBA", (w, h), (0, 0, 0, 0)).save(blank)
    lines = ["ffconcat version 1.0"]
    last: Path = blank
    for k, (a, b, cue, at) in enumerate(states):
        if cue is None:
            last = blank
        else:
            last = work / f"cap_{k:05d}.png"
            layer((w, h), cue, at, style).save(last, optimize=False, compress_level=1)
        lines.append(f"file '{last.name}'")
        lines.append(f"duration {b - a:.4f}")
    lines.append(f"file '{last.name}'")
    listing = work / "captions.ffconcat"
    listing.write_text("\n".join(lines) + "\n", encoding="utf-8")
    vd, _ = durations(Path(video))
    r = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(video), "-f", "concat", "-safe", "0", "-i", str(listing),
            "-filter_complex", f"[1:v]fps={fps:.6f},format=rgba[c];[0:v][c]overlay=0:0:eof_action=pass:repeatlast=0,format=yuv420p[v]",
            "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", f"{fps:.6f}",
            *(["-t", f"{vd:.3f}"] if vd else []), str(out_path),
        ],
        capture_output=True,
        check=False,
    )
    if r.returncode != 0 or not Path(out_path).exists():
        raise JobError("render_failed", "could not draw the captions")
    return Path(out_path)
