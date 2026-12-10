"""Phase 14 jobs — Shorts cutter.

- shorts.find   (cpu, free): the best 30–60 s moments of a finished video from its sentence timings and pauses.
- shorts.render (cpu): every picked moment as a 1080×1920, 30 fps Short — Fit or Fill framing, big burned captions
  (rule 14), sound cut on the pauses with 30 ms fades and mastered to −14 LUFS / −1.5 dBTP, picture = sound within
  50 ms (rule 16). One job for all, "Making Short 2 of 3".
- shorts.zip    (cpu): "Download all" as one zip.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from ..common.errors import JobError
from ..shorts import moments as mm


def _num(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def find(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    duration = _num(data.get("duration"))
    if duration <= 0:
        raise JobError("bad_input", "no video length")
    pauses = data.get("pauses") or []
    sentences = [s for s in (data.get("sentences") or []) if isinstance(s, dict)]
    if not sentences and data.get("words"):
        sentences = mm.sentences_from_words([w for w in data["words"] if isinstance(w, dict) and "s" in w and "e" in w], pauses)
    if not sentences:
        raise JobError("no_speech", "no timed sentences")
    count = max(1, min(10, int(_num(data.get("count"), 5))))
    ctx.progress(30, "Looking for good moments…", force=True)
    found = mm.find_moments(sentences, pauses, duration, [s for s in (data.get("scenes") or []) if isinstance(s, dict)], count)
    ctx.progress(95, "Looking for good moments…", force=True)
    return {
        "source_id": data.get("source_id"),
        "moments": found,
        "summary": f"{len(found)} moment{'s' if len(found) != 1 else ''} found." if found else "No clear 30–60 second moments.",
    }


# ---------------------------------------------------------------- shorts.render

MAX_SECONDS = 60.0
MIN_SECONDS = 15.0
AUDIO_FADE = 0.030  # 30 ms fades at both cut points
PREROLL = 0.2  # a Short that starts on a scene's first frame shows that scene 0.2 s into its animation
SYNC_LIMIT = 0.05  # rule 16


def _ext_of(url: str) -> str:
    tail = url.split("?", 1)[0].rsplit("/", 1)[-1]
    return "." + tail.rsplit(".", 1)[-1].lower()[:6] if "." in tail else ".mp4"


def preroll_start(t0: float, scenes: list[dict[str, Any]], fps: int = 30) -> float:
    """Where the picture starts: t0, or 0.2 s into the scene when the Short would open on that scene's first frame
    (a drawn scene's first frame is still nearly blank paper). The sound always starts at t0."""
    for sc in scenes:
        a = _num(sc.get("t0"), -1)
        if a >= 0 and a - 1 / fps <= t0 < a + PREROLL:
            return round(a + PREROLL, 3)
    return t0


def caption_style(cfg: dict[str, Any] | None, options: dict[str, Any] | None) -> Any:
    from ..render.captions import CaptionStyle

    from ..shorts.frame import CAPTION_CENTER, W

    o = dict(options or {})
    o["size"] = o.get("size") if o.get("size") in ("S", "M", "L") else "L"
    style = CaptionStyle.from_config(cfg or {}, o)
    style.ref_width = W  # sizes as drawn on a 1080-wide frame: big captions (rule 14)
    style.center_y = CAPTION_CENTER
    return style


def short_words(words: list[dict[str, Any]], t0: float, t1: float) -> list[dict[str, Any]]:
    """Caption words inside the Short, on its own clock."""
    out = []
    for w in words:
        s, e = _num(w.get("s"), -1), _num(w.get("e"), -1)
        if s >= t0 - 0.01 and e <= t1 + 0.01 and e > s:
            out.append({**w, "s": round(max(0.0, s - t0), 3), "e": round(min(t1, e) - t0, 3)})
    return out


def picture(src: Path, look: str, pic_start: float, hold: float, seconds: float, framing: str, focus: float, keys: list[tuple[float, float]] | None, name_png: Path | None, out: Path) -> Path:
    """The tall picture (no sound): framing graph, optional held first frame (pre-roll), channel name layer."""
    from ..edit.media import _run
    from ..shorts import frame as fr

    frames = int(round(seconds * fr.FPS))
    if framing == "fill":
        graph = fr.fill_graph(focus, keys, label_in="src", label_out="pic")
    else:
        graph = fr.fit_graph(look, label_in="src", label_out="pic")
    pre = f"[0:v]fps={fr.FPS},setpts=PTS-STARTPTS" + (f",tpad=start_mode=clone:start_duration={hold:.3f}" if hold > 0 else "") + "[src];"
    tail = f";[pic]tpad=stop_mode=clone:stop={frames},trim=end_frame={frames},setpts=PTS-STARTPTS[v0]"
    inputs = ["-ss", f"{pic_start:.3f}", "-t", f"{seconds - hold + 1:.3f}", "-i", str(src)]
    if name_png is not None:
        inputs += ["-loop", "1", "-framerate", str(fr.FPS), "-i", str(name_png)]
        tail += ";[v0][1:v]overlay=0:0:shortest=0:eof_action=repeat,format=yuv420p[v]"
    else:
        tail += ";[v0]format=yuv420p[v]"
    r = _run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *inputs, "-filter_complex", pre + graph + tail,
        "-map", "[v]", "-an", "-frames:v", str(frames), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p", "-r", str(fr.FPS), str(out),
    ])
    if r.returncode != 0 or not out.exists():
        raise JobError("render_failed", "could not frame the picture: " + r.stderr.decode("utf-8", "replace")[-200:])
    return out


def sound(src: Path, t0: float, seconds: float, work: Path, name: str) -> Path:
    """The Short's sound: cut exactly at the pauses, 30 ms fades in and out, mastered to −14 LUFS / −1.5 dBTP."""
    from ..render import audio as raudio
    from .edit import load_window

    n = int(round(seconds * raudio.RATE))
    x = raudio.fit_length(load_window(src, t0, seconds), n)
    x = (x * raudio.fades(n, AUDIO_FADE, AUDIO_FADE)).astype(np.float32)
    mix = raudio.write_float_wav(work / f"{name}_mix.wav", x)
    return raudio.master(mix, work / f"{name}_master.wav", n)


def make_one(ctx: Any, src: Path, data: dict[str, Any], s: dict[str, Any], work: Path) -> dict[str, Any]:
    from ..align.measure import loudness
    from ..render import encode
    from ..render.captions import burn
    from ..shorts import frame as fr
    from ..shorts import moments as mm
    from .edit import loudness_ok

    t0, t1 = round(_num(s.get("t0")), 3), round(_num(s.get("t1")), 3)
    duration = _num(data.get("duration"), 0.0)
    seconds = round(t1 - t0, 3)
    if not (MIN_SECONDS - 0.01 <= seconds <= MAX_SECONDS + 0.001):
        raise JobError("bad_input", f"a Short must be {int(MIN_SECONDS)}–{int(MAX_SECONDS)} seconds")
    pauses = data.get("pauses") or []
    if pauses and not (mm.on_pause(t0, pauses, duration or t1) and mm.on_pause(t1, pauses, duration or t1)):
        raise JobError("not_on_pause", "a cut does not land on a pause")
    look = str(data.get("look") or "recording")
    scenes = [x for x in (data.get("scenes") or []) if isinstance(x, dict)]
    work.mkdir(parents=True, exist_ok=True)

    pic_start = preroll_start(t0, scenes) if scenes else t0
    hold = round(pic_start - t0, 3)
    framing = "fill" if s.get("framing") == "fill" else "fit"
    keys = fr.action_keys(src, scenes, t0, t1) if framing == "fill" and s.get("follow_action") and scenes else None
    name = fr.name_png(str(data.get("channel_name") or ""), look if framing == "fit" else "recording", work / "name.png") if s.get("show_channel_name", True) and data.get("channel_name") else None
    pic = picture(src, look, pic_start, hold, seconds, framing, _num(s.get("focus"), 0.5), keys, name, work / "picture.mp4")

    words = short_words([w for w in (data.get("words") or []) if isinstance(w, dict)], t0, t1)
    if words:
        cap = s.get("captions") if isinstance(s.get("captions"), dict) else {}
        style = caption_style(cap.get("style"), cap.get("options"))
        pic = burn(pic, words, style, work / "picture_captions.mp4", fr.FPS, seconds, work / "captions")

    mastered = sound(src, t0, seconds, work, "short")
    out = encode.mux(pic, mastered, work / "short.mp4")
    v, a = encode.durations(out)
    if v is None or a is None or abs(v - a) > SYNC_LIMIT:
        raise JobError("duration_mismatch", f"picture {v} vs sound {a}")
    if v > MAX_SECONDS + SYNC_LIMIT:
        raise JobError("bad_input", "longer than 60 seconds")
    level = loudness(out)
    ok_loud = loudness_ok(level.lufs, level.true_peak_db)
    checks = [
        {"key": "size", "ok": True, "line": f"{fr.W}×{fr.H}, {fr.FPS} fps"},
        {"key": "av_sync", "ok": True, "line": f"Picture {v:.2f} s, sound {a:.2f} s — within 0.05 s"},
        {"key": "loudness", "ok": ok_loud, "line": f"{level.lufs} LUFS, peak {level.true_peak_db} dB"},
    ]
    if not ok_loud:
        raise JobError("loudness_off", f"{level.lufs} LUFS, peak {level.true_peak_db}")
    path = ctx.upload(out, "short_video", "video/mp4")
    return {
        "id": s.get("id"), "ok": True, "video_path": path, "duration": round(v, 3), "duration_audio": round(a, 3),
        "lufs": level.lufs, "true_peak_db": level.true_peak_db, "auto_checks": checks, "preroll": hold > 0,
        "captions": bool(words), "follow_keys": keys or [],
    }


def render(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """All picked moments in one job ("Making Short 2 of 3"). Each Short gets a second try by itself; a Short that fails
    twice is reported as failed and the others still finish."""
    urls = data.get("file_urls") or {}
    if not urls.get("source"):
        raise JobError("input_missing", "the video was deleted")
    shorts = [s for s in (data.get("shorts") or []) if isinstance(s, dict)][:10]
    if not shorts:
        raise JobError("bad_input", "no Shorts picked")
    ctx.progress(2, "Getting the video", force=True)
    src = Path(ctx.download(str(urls["source"]), "source" + _ext_of(str(urls["source"]))))
    out: list[dict[str, Any]] = []
    for k, s in enumerate(shorts):
        label = f"Making Short {k + 1} of {len(shorts)}"
        ctx.progress(5 + 90 * k / len(shorts), label, force=True)
        last: JobError | None = None
        for attempt in (1, 2):
            if ctx.cancelled():
                raise JobError("cancelled", "stopped")
            try:
                out.append(make_one(ctx, src, data, s, ctx.scratch / f"short{k}_{attempt}"))
                last = None
                break
            except JobError as exc:
                last = exc
                if exc.code in ("bad_input", "not_on_pause"):
                    break
        if last is not None:
            out.append({"id": s.get("id"), "ok": False, "code": last.code})
    made = sum(1 for o in out if o["ok"])
    if not made:
        first = next((o for o in out if not o["ok"]), {"code": "render_failed"})
        raise JobError(str(first.get("code") or "render_failed"), "no Short could be made")
    ctx.progress(98, "Saving the Shorts", force=True)
    return {"source_id": data.get("source_id"), "shorts": out, "summary": f"{made} of {len(out)} Short{'s' if len(out) != 1 else ''} made."}


# ---------------------------------------------------------------- shorts.zip


def safe_name(title: str, k: int) -> str:
    import re

    base = re.sub(r"[^\w .,'()-]+", "", title or "").strip()[:60] or "Short"
    return f"{k:02d} - {base}.mp4"


def zip_all(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """"Download all": the finished Shorts in one zip (stored, not compressed — MP4s do not shrink)."""
    import zipfile

    urls = data.get("file_urls") or {}
    items = [x for x in (data.get("items") or []) if isinstance(x, dict) and urls.get(f"s_{x.get('id')}")]
    if not items:
        raise JobError("input_missing", "the Shorts were deleted")
    out = ctx.scratch / "shorts.zip"
    seen: set[str] = set()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED) as z:
        for k, x in enumerate(items):
            ctx.progress(5 + 85 * k / len(items), f"Packing Short {k + 1} of {len(items)}", force=True)
            f = ctx.download(str(urls[f"s_{x['id']}"]), f"s{k}.mp4")
            name = safe_name(str(x.get("title") or ""), k + 1)
            while name in seen:
                name = name.replace(".mp4", " (2).mp4")
            seen.add(name)
            z.write(f, name)
    path = ctx.upload(out, "shorts_zip", "application/zip")
    return {"source_id": data.get("source_id"), "zip_path": path, "count": len(items), "summary": f"{len(items)} Shorts in one zip."}


# ---------------------------------------------------------------- the Look panel's 9:16 still (render.scene_stills, variant shorts.still)


def still_image(src: Path, data: dict[str, Any], work: Path) -> Any:
    """One 1080×1920 frame of a moment as the Short would show it: framing, background, channel name and the caption
    being said at that moment (or the moment's first caption)."""
    from PIL import Image

    from ..align.srt import make_cues
    from ..edit.media import _run
    from ..render.captions import active_cue, layer
    from ..shorts import frame as fr

    t0, t1 = _num(data.get("t0")), _num(data.get("t1"))
    at = _num(data.get("at"), t0 + min(2.0, max(0.0, t1 - t0) / 2))
    look = str(data.get("look") or "recording")
    framing = "fill" if data.get("framing") == "fill" else "fit"
    scenes = [x for x in (data.get("scenes") or []) if isinstance(x, dict)]
    keys = fr.action_keys(src, scenes, t0, t1) if framing == "fill" and data.get("follow_action") and scenes else None
    if framing == "fill":
        graph = fr.fill_graph(_num(data.get("focus"), 0.5), [(k - (at - t0), c) for k, c in keys] if keys else None, label_in="0:v", label_out="v")
    else:
        graph = fr.fit_graph(look, label_in="0:v", label_out="v")
    work.mkdir(parents=True, exist_ok=True)
    png = work / "still.png"
    r = _run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{max(0.0, at):.3f}", "-i", str(src), "-filter_complex", graph, "-map", "[v]", "-frames:v", "1", str(png)])
    if r.returncode != 0 or not png.exists():
        raise JobError("render_failed", "could not draw the preview")
    img = Image.open(png).convert("RGBA")
    if data.get("show_channel_name", True) and data.get("channel_name"):
        img.alpha_composite(Image.open(fr.name_png(str(data["channel_name"]), look if framing == "fit" else "recording", work / "name.png")).convert("RGBA"))
    words = short_words([w for w in (data.get("words") or []) if isinstance(w, dict)], t0, t1)
    if words:
        cap = data.get("captions") if isinstance(data.get("captions"), dict) else {}
        style = caption_style(cap.get("style"), cap.get("options"))
        cues = make_cues(words, max_words=style.words_per_cue, duration=t1 - t0)
        cue = active_cue(cues, at - t0) or (cues[0] if cues else None)
        if cue is not None:
            img.alpha_composite(layer((fr.W, fr.H), cue, max(at - t0, cue.start + 0.001), style))
    return img.convert("RGB")


def still(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    urls = data.get("file_urls") or {}
    if not urls.get("source"):
        raise JobError("input_missing", "the video was deleted")
    ctx.progress(10, "Getting the video", force=True)
    src = Path(ctx.download(str(urls["source"]), "source" + _ext_of(str(urls["source"]))))
    ctx.progress(50, "Drawing the tall preview", force=True)
    img = still_image(src, data, ctx.scratch / "still")
    out = ctx.scratch / "shorts_still.jpg"
    img.resize((540, 960)).save(out, quality=85)
    return {"variant": "shorts.still", "short_id": data.get("short_id"), "stills": [{"at": "moment", "t": _num(data.get("at"), _num(data.get("t0"))), "path": ctx.upload(out, "scene_still", "image/jpeg")}]}


# ---------------------------------------------------------------- llm.shorts_pick (optional, Claude meter)

PICK_MAX_TOKENS = 1200


def _mmss(t: float) -> str:
    t = max(0, int(round(t)))
    return f"{t // 60}:{t % 60:02d}"


def shorts_pick(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """"Ask Claude to pick": the free scorer's candidate windows (all on pauses) and the timed sentences go to Claude,
    which ranks its picks with a reason and a title under 60 characters. Only listed windows can come back, overlaps are
    dropped, and every title is run through the content rules (hits are reported; the app blocks them)."""
    from ..llm.client import ClaudeClient
    from ..llm.content_rules import find_hits
    from ..llm.prompts import fill, system_prompt
    from ..llm import schemas
    from . import llm as llm_jobs

    duration = _num(data.get("duration"))
    pauses = data.get("pauses") or []
    sentences = [s for s in (data.get("sentences") or []) if isinstance(s, dict)]
    if not sentences and data.get("words"):
        sentences = mm.sentences_from_words([w for w in data["words"] if isinstance(w, dict)], pauses)
    if duration <= 0 or not sentences:
        raise JobError("no_speech", "no timed sentences")
    count = max(1, min(10, int(_num(data.get("count"), 5))))
    cands = mm.score_windows(sentences, pauses, duration, [s for s in (data.get("scenes") or []) if isinstance(s, dict)])[:30]
    if not cands:
        return {"source_id": data.get("source_id"), "moments": [], "summary": "No clear 30–60 second moments."}
    by_id = {f"c{k + 1}": c for k, c in enumerate(cands)}
    sent_lines = "\n".join(f"{_mmss(float(s['t0']))} {str(s['text'])[:300]}" for s in sentences)[:24000]
    cand_lines = "\n".join(f"- {cid} · {_mmss(c['t0'])}–{_mmss(c['t1'])} · {round(c['seconds'])} s · {c['first_line'][:80]}" for cid, c in by_id.items())
    channel = data.get("channel") if isinstance(data.get("channel"), dict) else {"name": "this channel"}

    def check(ans: Any) -> str | None:
        bad = [p["id"] for p in ans["picks"] if p["id"] not in by_id]
        return f"use only the listed ids (not {', '.join(bad)})" if bad else None

    client = ClaudeClient.for_job(ctx, data, sender=llm_jobs.SENDER)
    ctx.progress(20, "Asking Claude to pick the moments", force=True)
    prompt = fill("shorts_pick", {"sentences": sent_lines, "candidates": cand_lines, "count": count})
    out = client.ask_json(system_prompt(channel), prompt, schemas.SHORTS_PICK, max_tokens=int(_num(data.get("max_tokens"), PICK_MAX_TOKENS)), check=check)
    chosen: list[dict[str, Any]] = []
    for p in out["picks"]:
        c = by_id.get(p["id"])
        if not c or any(c["t0"] < x["t1"] and x["t0"] < c["t1"] for x in chosen):
            continue
        title = mm.short_title(str(p["title"]))
        chosen.append({**c, "reason": str(p["reason"]).strip()[:300], "title": title, "content_labels": list(dict.fromkeys(h["label"] for h in find_hits(title))), "picked_by": "claude"})
        if len(chosen) >= count:
            break
    for k, c in enumerate(chosen):
        c["rank"] = k + 1
    report = client.report()
    ctx.usage = report
    return {"source_id": data.get("source_id"), "moments": chosen, "usage": report, "summary": f"Claude picked {len(chosen)} moment{'s' if len(chosen) != 1 else ''}."}
