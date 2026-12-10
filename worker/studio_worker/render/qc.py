"""Quality check of a finished render (Phase 9, step 7) and its contact sheet.

Automatic checks, each {key, ok, line, ...numbers}:
- av_sync: picture and sound lengths (ffprobe) within 0.05 s — the fix is in the scene list, never by stretching;
- loudness: measured integrated LUFS and true peak of the finished file (pass −15…−13 LUFS, peak ≤ −1.4 dB);
- length: above the channel minimum (full film only);
- stills: no still on screen longer than 12 s (moving kinds excepted);
- pauses: every cut on a pause in the voice (±0.05 s; the first scene is exempt);
- blank: no blank or single-colour scene (one late frame per scene from the real video: pixel standard deviation
  under 3 on the frame minus the paper background, or on the frame itself);
- delays: an item whose delay is longer than its scene (it would never appear);
- labels: no "AI illustration"-style label words in any on-screen text (rule 3);
- chapters: the chapter label in the header matches the chapter being spoken at each sampled frame;
- size: the finished file is 1920×1080 at 30 frames a second (rule 17);
- palette: every drawn scene sits on its look's background, and doodle colours stay inside the doodle palette —
  paper, ink, grey, one red accent and blue (rule 17; photos, AI pictures and recordings are not drawn);
- cards and maps looks: the extra checks in qc_looks.py (sections, hook words, quote sources, map labels).
Spelling of on-screen text is checked by the app (same list as the scene plan check).
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from ..align.measure import loudness
from ..common.errors import JobError
from . import encode
from .canvas import BLUE, PAPER, RED
from .engines import on_screen_texts
from .engines import cards as cards_engine
from .engines import maps as maps_engine
from .engines import painted as painted_engine
from .engines.doodle import chapter_label
from .timeline import FPS, chapter_at

SYNC_MAX = 0.05
LUFS_RANGE = (-15.0, -13.0)
PEAK_MAX = -1.4
STILL_MAX = 12.0
PAUSE_SLACK = 0.05
BLANK_STD = 3.0
SHEET_FRAMES = 16
TILE = (480, 270)
MOVING_KINDS = ("clip", "split", "recording", "ai_clip", "hook")
LABEL_WORDS = re.compile(
    r"\b(ai[\s-]*(illustration|illustrated|generated|image|picture|art|artwork|render(ed)?|made|created)|"
    r"(illustration|image|picture|art)\s+(by|from|made\s+(by|with))\s+ai|made\s+with\s+ai|generated\s+by\s+ai|"
    r"midjourney|dall[\s-]?e|stable\s+diffusion)\b",
    re.I,
)


SIZE = (1920, 1080)
# The background of drawn scenes per look (cards: light cards and the dark hook; painted: its dark text cards).
# Maps: the dark sea and the land drawn on it.
LOOK_BACKGROUNDS: dict[str, tuple[tuple[int, int, int], ...]] = {
    "doodle": (PAPER,),
    "cards": (cards_engine.BG, cards_engine.HOOK_BG),
    "maps": (maps_engine.BG, maps_engine.LAND),
    "painted": (painted_engine.BG,),
}
# Scenes that show a photo, an AI picture or a recording: their colours are not drawn by the studio.
NOT_DRAWN = ("photo_full", "money_photo", "photo_pair", "ai_picture", "ai_clip", "clip", "split", "recording", "score", "hook")
BG_TOLERANCE = 12.0
BG_MIN_SHARE = 0.2
OFF_PALETTE_MAX = 0.02


def _hue(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Hue in degrees (0–360) and saturation (0–1) of an (N, 3) float array of 0–255 colours."""
    mx = rgb.max(axis=1)
    mn = rgb.min(axis=1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0.0)
    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    d = np.maximum(mx - mn, 1e-6)
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60.0
    return h, sat


def _accent_hues() -> list[float]:
    h, _ = _hue(np.array([RED, BLUE], dtype=np.float32))
    return [float(x) for x in h]


def palette_numbers(frame: np.ndarray, look: str) -> tuple[float, float]:
    """(share of the frame on the look's background, share of strongly coloured pixels outside the doodle palette)."""
    px = frame.reshape(-1, 3).astype(np.float32)
    bgs = np.array(LOOK_BACKGROUNDS.get(look, (PAPER,)), dtype=np.float32)
    dist = np.sqrt(((px[:, None, :] - bgs[None, :, :]) ** 2).sum(axis=2)).min(axis=1)
    bg_share = float((dist <= BG_TOLERANCE).mean())
    if look != "doodle":
        return bg_share, 0.0
    h, sat = _hue(px)
    coloured = (sat > 0.35) & (px.max(axis=1) > 60)
    near = np.zeros(len(px), dtype=bool)
    for a in _accent_hues():
        diff = np.abs(((h - a) + 180.0) % 360.0 - 180.0)
        near |= diff <= 25.0
    off = float((coloured & ~near).mean())
    return bg_share, off


def clock(seconds: float | None, decimals: int = 2) -> str:
    if seconds is None:
        return "—"
    m, s = divmod(max(0.0, float(seconds)), 60)
    return f"{int(m)}:{s:0{3 + decimals}.{decimals}f}" if decimals else f"{int(m)}:{int(round(s)):02d}"


def dB(v: float) -> str:
    return f"{v:.1f}".replace("-", "−")


def has_label_words(text: str) -> bool:
    return bool(LABEL_WORDS.search(text or ""))


def select_frames(video: Path, numbers: list[int], size: tuple[int, int] = TILE) -> list[np.ndarray]:
    """The given frame numbers from the video in one ffmpeg pass, as small RGB arrays (in the order asked)."""
    if not numbers:
        return []
    want = sorted(set(max(0, int(n)) for n in numbers))
    expr = "+".join(f"eq(n\\,{n})" for n in want)
    w, h = size
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(video), "-vf", f"select='{expr}',scale={w}:{h}", "-vsync", "0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True,
        timeout=1200,
        check=False,
    )
    if r.returncode != 0:
        raise JobError("render_failed", "could not read frames back")
    size_b = w * h * 3
    got = [np.frombuffer(r.stdout[i * size_b : (i + 1) * size_b], dtype=np.uint8).reshape(h, w, 3) for i in range(len(r.stdout) // size_b)]
    by_n = {n: got[k] for k, n in enumerate(want) if k < len(got)}
    last = got[-1] if got else np.zeros((h, w, 3), np.uint8)
    return [by_n.get(max(0, int(n)), last) for n in numbers]


def blank(frame: np.ndarray) -> bool:
    f = frame.astype(np.float32)
    return float((f - np.array(PAPER, np.float32)).std()) < BLANK_STD or float(f.std()) < BLANK_STD


def late_frame(sp: Any) -> int:
    return sp.f0 + max(0, int(sp.frames * 0.8) - 1)


def _check(key: str, ok: bool, line: str, **numbers: Any) -> dict[str, Any]:
    return {"key": key, "ok": bool(ok), "line": line, **numbers}


def run(video: Path, scenes: list[dict[str, Any]], spans: list[Any], data: dict[str, Any], kind: str) -> dict[str, Any]:
    v, a = encode.durations(video)
    loud = loudness(video)
    checks: list[dict[str, Any]] = []

    if v is None or a is None:
        checks.append(_check("av_sync", False, "Could not read the picture and sound lengths."))
    else:
        gap = abs(v - a)
        line = f"{clock(v)} vs {clock(a)} — " + ("OK, within 0.05 s" if gap <= SYNC_MAX else f"Picture and sound lengths differ by {gap:.2f} s.")
        checks.append(_check("av_sync", gap <= SYNC_MAX, line, video=round(v, 3), audio=round(a, 3), gap=round(gap, 3)))

    if loud.lufs is None or loud.true_peak_db is None:
        checks.append(_check("loudness", False, "Loudness could not be measured."))
    else:
        ok = LUFS_RANGE[0] <= loud.lufs <= LUFS_RANGE[1] and loud.true_peak_db <= PEAK_MAX
        checks.append(_check("loudness", ok, f"{dB(loud.lufs)} LUFS, peak {dB(loud.true_peak_db)} dB — " + ("OK" if ok else "aim for −14 LUFS and a peak at or below −1.5 dB"), lufs=loud.lufs, true_peak_db=loud.true_peak_db))

    if kind == "full":
        minimum = float(data.get("min_seconds") or 0)
        length = v or 0.0
        ok = length >= minimum
        need = f" (needs at least {clock(minimum, 0)})" if minimum else ""
        checks.append(_check("length", ok, f"Length {clock(length, 0)} — " + ("OK" if ok else "too short") + need, seconds=round(length, 2), minimum=minimum))

    long_ = [(scenes[sp.index], sp.frames / FPS) for sp in spans if scenes[sp.index].get("kind") not in MOVING_KINDS and sp.frames / FPS > STILL_MAX + 0.05]
    checks.append(_check("stills", not long_, "No still longer than 12 s — OK" if not long_ else "Longer than 12 s: " + ", ".join(f"scene {s.get('idx')} ({secs:.1f} s)" for s, secs in long_[:8]), scenes=[int(s.get("idx") or 0) for s, _ in long_]))

    pauses = [(float(p[0]), float(p[1])) for p in (data.get("pauses") or []) if isinstance(p, (list, tuple)) and len(p) == 2]
    if pauses:
        off = [scenes[sp.index] for sp in spans[1:] if not any(a0 - PAUSE_SLACK <= float(scenes[sp.index].get("t0") or 0) <= b0 + PAUSE_SLACK for a0, b0 in pauses)]
        checks.append(_check("pauses", not off, "Every cut on a pause — OK" if not off else "Not on a pause: " + ", ".join(f"scene {s.get('idx')}" for s in off[:8]), scenes=[int(s.get("idx") or 0) for s in off]))
    else:
        checks.append(_check("pauses", True, "Every cut on a pause — no pause map to check against", skipped=True))

    frames = select_frames(video, [late_frame(sp) for sp in spans])
    empty = [scenes[sp.index] for sp, f in zip(spans, frames) if blank(f)]
    checks.append(_check("blank", not empty, "No blank or single-colour scene — OK" if not empty else "Blank or single-colour: " + ", ".join(f"scene {s.get('idx')}" for s in empty[:8]), scenes=[int(s.get("idx") or 0) for s in empty]))

    late: list[str] = []
    for sp in spans:
        sc = scenes[sp.index]
        spec = sc.get("spec") if isinstance(sc.get("spec"), dict) else {}
        for it in spec.get("items") or []:
            if isinstance(it, dict) and isinstance(it.get("delay"), (int, float)) and float(it["delay"]) >= sp.frames / FPS:
                late.append(f"scene {sc.get('idx')}")
                break
    checks.append(_check("delays", not late, "Every item appears in its scene — OK" if not late else "Would never appear: " + ", ".join(late[:8])))

    texts = [(sc.get("idx"), t) for sc in (scenes[sp.index] for sp in spans) for t in on_screen_texts(sc)]
    texts += [(None, str(data.get("channel_name") or ""))] + [(None, str(c.get("title") or "")) for c in (data.get("chapters") or []) if isinstance(c, dict)]
    labelled = [f"scene {i}" if i else "header" for i, t in texts if has_label_words(t)]
    checks.append(_check("labels", not labelled, "No “AI illustration” labels in frames — OK" if not labelled else "Label words found: " + ", ".join(labelled[:8])))

    chapters = [c for c in (data.get("chapters") or []) if isinstance(c, dict)]
    if chapters:
        wrong = []
        for t in sheet_times(spans):
            sp = next((s for s in spans if s.f0 <= int(t * FPS) < s.f1), spans[-1])
            shown = int(scenes[sp.index].get("chapter_no") or 1)
            spoken = chapter_at(chapters, t)
            if spoken and int(spoken.get("no", shown)) != shown:
                wrong.append(f"{clock(t, 0)} shows {shown:02d}, voice is on {int(spoken['no']):02d}")
        checks.append(_check("chapters", not wrong, "Chapter label matches the voice — OK" if not wrong else "; ".join(wrong[:6])))

    shape = encode.video_shape(video)
    if shape is None:
        checks.append(_check("size", False, "Could not read the picture size."))
    else:
        w, h, fps = shape
        ok = (w, h) == SIZE and abs(fps - FPS) < 0.01
        checks.append(_check("size", ok, f"{w}×{h} at {fps:g} frames a second — " + ("OK" if ok else "should be 1920×1080 at 30"), width=w, height=h, fps=fps))

    look = str(data.get("look") or "doodle")
    bad_bg: list[str] = []
    bad_colour: list[str] = []
    worst_off = 0.0
    for sp, f in zip(spans, frames):
        sc = scenes[sp.index]
        if str(sc.get("kind") or "") in NOT_DRAWN:
            continue
        bg_share, off = palette_numbers(f, look)
        if bg_share < BG_MIN_SHARE:
            bad_bg.append(f"scene {sc.get('idx')}")
        if off > OFF_PALETTE_MAX:
            bad_colour.append(f"scene {sc.get('idx')}")
        worst_off = max(worst_off, off)
    if bad_bg or bad_colour:
        parts = ([f"Not on the look's background: {', '.join(bad_bg[:6])}"] if bad_bg else []) + ([f"Colours outside the palette: {', '.join(bad_colour[:6])}"] if bad_colour else [])
        checks.append(_check("palette", False, "; ".join(parts), worst_off_palette=round(worst_off, 4)))
    else:
        checks.append(_check("palette", True, "Background and colours match the look — OK", worst_off_palette=round(worst_off, 4)))

    from .qc_looks import run as look_checks

    checks += look_checks(scenes, spans, data)

    # `_late_frames` (one late frame per scene, 480×270) is reused by the caller for the scene thumbnails (Phase 12);
    # it is taken out of the result before anything is sent to the app.
    return {"duration_video": round(v, 3) if v is not None else None, "duration_audio": round(a, 3) if a is not None else None, "lufs": loud.lufs, "true_peak_db": loud.true_peak_db, "auto_checks": checks, "_late_frames": frames}


def sheet_times(spans: list[Any], count: int = SHEET_FRAMES) -> list[float]:
    total = spans[-1].f1 if spans else 0
    return [round(((k + 0.5) / count) * total / FPS, 3) for k in range(count)]


def frame_meta(t: float, spans: list[Any], scenes: list[dict[str, Any]], data: dict[str, Any]) -> dict[str, Any]:
    sp = next((s for s in spans if s.f0 <= int(round(t * FPS)) < s.f1), spans[-1])
    sc = scenes[sp.index]
    no = int(sc.get("chapter_no") or 1)
    title = next((str(c.get("title") or "") for c in (data.get("chapters") or []) if isinstance(c, dict) and int(c.get("no", 0)) == no), "")
    return {"t": t, "scene_id": sc.get("id"), "scene_idx": int(sc.get("idx") or 0), "chapter_no": no, "chapter_label": chapter_label(no, title)}


def sheet_image(tiles: list[np.ndarray], cols: int = 4) -> Image.Image:
    rows = max(1, (len(tiles) + cols - 1) // cols)
    out = Image.new("RGB", (TILE[0] * cols, TILE[1] * rows), PAPER)
    for k, t in enumerate(tiles):
        out.paste(Image.fromarray(t).resize(TILE), ((k % cols) * TILE[0], (k // cols) * TILE[1]))
    return out


def frames_at(ctx: Any, video: Path, times: list[float], spans: list[Any], scenes: list[dict[str, Any]], data: dict[str, Any], sheet: bool) -> dict[str, Any]:
    """Grabs frames at `times`, uploads each (960 px) and, if asked, the tiled sheet. Returns frames + sheet_path."""
    big = select_frames(video, [int(round(t * FPS)) for t in times], (960, 540))
    out: list[dict[str, Any]] = []
    for k, (t, f) in enumerate(zip(times, big)):
        p = ctx.scratch / f"frame_{k:03d}.jpg"
        Image.fromarray(f).save(p, quality=85)
        meta = frame_meta(t, spans, scenes, data)
        meta["path"] = ctx.upload(p, "render_frame", "image/jpeg")
        meta["blank"] = blank(f[::2, ::2])
        out.append(meta)
    res: dict[str, Any] = {"frames": out}
    if sheet:
        sp = ctx.scratch / "sheet.jpg"
        sheet_image([f[::2, ::2] for f in big]).save(sp, quality=85)
        res["sheet_path"] = ctx.upload(sp, "render_sheet", "image/jpeg")
    return res


def contact_sheet(ctx: Any, video: Path, scenes: list[dict[str, Any]], spans: list[Any], data: dict[str, Any], upload: bool = True) -> dict[str, Any]:
    """16 frames spread evenly across the film (each with its time, scene and chapter label) + the 4×4 sheet."""
    if not upload:
        return {}
    ctx.progress(97, "Making the contact sheet", force=True)
    return frames_at(ctx, video, sheet_times(spans), spans, scenes, data, sheet=True)
