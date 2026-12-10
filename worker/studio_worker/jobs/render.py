"""Phase 9 jobs: render.sample (STOP 2's 2-minute sample), render.full (the full film, or one half of a film over
20 minutes), render.join (joins the two halves and does the sound). All on the CPU pool (Modal credit, no ₹ cost).
Phase 12: every finished render also reports the hash each scene was built from (`scene_hashes`, for "Changed — not
rebuilt yet") and one small late frame per scene (`thumbs`, 320×180 JPEG, for the editor's scene strip);
render.remix re-does only the sound of a finished video (music / sound effects changed) — the picture is copied as is.

All rendering runs here on the worker, never on Vercel. Rule 16: one loudness pass to −14 LUFS / −1.5 dBTP and the
picture and sound lengths within 0.05 s (measured, reported). Rule 17: doodle look. Rule 6: everything this job makes
is uploaded as 24-hour files (the full film as `final`), and the scene cache on the worker is purged after 24 hours.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from PIL import Image

from ..common.errors import JobError
from ..render import audio, encode, qc
from ..render import timeline as tl
from ..render.pipeline import EngineArgs, render_video
from ..render.engines import on_screen_texts

MAX_SCENES = 2000
LOOKS = ("doodle", "cards", "maps", "painted")


def _scenes(data: dict[str, Any]) -> list[dict[str, Any]]:
    scenes = [s for s in (data.get("scenes") or []) if isinstance(s, dict)]
    if not scenes or len(scenes) > MAX_SCENES:
        raise JobError("bad_input", "no scenes")
    scenes.sort(key=lambda s: float(s.get("t0") or 0))
    return scenes


def _fetcher(ctx: Any, data: dict[str, Any]):
    urls = data.get("file_urls") or {}
    got: dict[str, str] = {}

    def fetch(keys: list[str]) -> dict[str, str]:
        for k in keys:
            if k in got:
                continue
            url = urls.get(k)
            if not url:
                continue  # the engine treats it as a missing photo (placeholder in the sample, error in the full film)
            suffix = Path(str(url).split("?", 1)[0]).suffix[:6] or ".bin"
            got[k] = str(ctx.download(str(url), f"in_{k}{suffix}"))
        return {k: got[k] for k in keys if k in got}

    return fetch


def _engine_args(data: dict[str, Any], allow_missing: bool) -> EngineArgs:
    return EngineArgs(
        channel_name=str(data.get("channel_name") or ""),
        chapters=[c for c in (data.get("chapters") or []) if isinstance(c, dict)],
        character_style=str(data.get("character_style") or "stick"),
        files={},
        allow_missing=allow_missing,
        look=_look(data),
        sides=[x for x in (data.get("sides") or []) if isinstance(x, dict)],
    )


def _look(data: dict[str, Any]) -> str:
    look = str(data.get("look") or "doodle")
    if look not in LOOKS:
        raise JobError("bad_input", "this look is not built yet")
    return look


def _picture(ctx: Any, data: dict[str, Any], scenes: list[dict[str, Any]], spans: list[tl.Span], allow_missing: bool, label: str) -> Any:
    args = _engine_args(data, allow_missing)

    def progress(done: int, total: int) -> None:
        ctx.progress(5 + 75 * done / max(1, total), f"{label} — {done} of {total}")

    def fail(idx: int, code: str) -> None:
        try:
            ctx.progress(80, f"Scene {idx} could not be drawn", force=True, detail={"failed_scene": idx, "code": code})
        except Exception:  # noqa: BLE001 - the failure itself is what matters
            pass

    return render_video(scenes, spans, args, ctx.scratch, progress, ctx.cancelled, fail, _fetcher(ctx, data))


def _sound(ctx: Any, data: dict[str, Any], seconds: float, scenes: list[dict[str, Any]], spans: list[tl.Span]) -> Path:
    fetch = _fetcher(ctx, data)
    voice = fetch(["voice"]).get("voice")
    if not voice:
        raise JobError("asset_missing", "voiceover")
    sound = data.get("sound") if isinstance(data.get("sound"), dict) else {}
    music_file = None
    music = sound.get("music") if isinstance(sound.get("music"), dict) else None
    if music and music.get("file"):
        music_file = fetch([str(music["file"])]).get(str(music["file"]))
        if not music_file:
            raise JobError("music_unreadable", "music file missing")
    placed = audio.sfx_events(scenes, spans) if sound.get("sfx_enabled", True) else []
    return audio.build(Path(voice), seconds, ctx.scratch, sfx=placed, sfx_level_db=float(sound.get("sfx_level_db", -20)), music=Path(music_file) if music_file else None, music_opts=music or {})


def _burn_captions(ctx: Any, data: dict[str, Any], picture: Path, seconds: float) -> Path:
    """Burned-in captions when the project has them on (Captions card), drawn from the words the app sends — the
    accepted timings with the Phase 12 hand fixes already applied (a fixed word, a forced new caption)."""
    cap = data.get("captions") if isinstance(data.get("captions"), dict) else None
    if not cap or not cap.get("burn"):
        return picture
    words = [w for w in (cap.get("words") or []) if isinstance(w, dict) and "s" in w and "e" in w and str(w.get("w") or "").strip()]
    if not words:
        return picture
    from ..render.captions import CaptionStyle, burn

    ctx.progress(81, "Drawing the captions", force=True)
    style = CaptionStyle.from_config(cap.get("style") or {}, cap.get("options") or {})
    return burn(picture, words, style, ctx.scratch / "picture_captions.mp4", tl.FPS, seconds, ctx.scratch / "captions")


def _finish(ctx: Any, data: dict[str, Any], kind: str, picture: Path, frames: int, scenes: list[dict[str, Any]], spans: list[tl.Span], t_end: float, drawn: int, reused: int) -> dict[str, Any]:
    seconds = frames / tl.FPS
    picture = _burn_captions(ctx, data, picture, seconds)
    ctx.progress(82, "Joining and evening out the sound", force=True)
    sound = _sound(ctx, data, seconds, scenes, spans)
    out = encode.mux(picture, sound, ctx.scratch / ("sample.mp4" if kind == "sample" else "video.mp4"))
    ctx.progress(90, "Checking the video", force=True)
    checks = qc.run(out, scenes, spans, data, kind)
    late = checks.pop("_late_frames", [])
    ctx.progress(95, "Saving the video", force=True)
    path = ctx.upload(out, "render_sample" if kind == "sample" else "render_full", "video/mp4")
    sheet = qc.contact_sheet(ctx, out, scenes, spans, data, upload=True)
    thumbs = scene_thumbs(ctx, scenes, spans, late)
    return {
        "render_id": data.get("render_id"),
        "kind": kind,
        "t_end": round(t_end, 3),
        "video_path": path,
        "bytes": out.stat().st_size,
        "frames_total": frames,
        "scenes_drawn": drawn,
        "scenes_reused": reused,
        "scene_hashes": scene_hashes(scenes, spans),
        "thumbs": thumbs,
        **checks,
        **sheet,
    }


THUMB = (320, 180)


def scene_hashes(scenes: list[dict[str, Any]], spans: list[tl.Span]) -> dict[str, str]:
    """{scene id: the hash it was built from} for the scenes in this render (the app's edit hash, else the spec hash)."""
    out: dict[str, str] = {}
    for sp in spans:
        sc = scenes[sp.index]
        if sc.get("id"):
            out[str(sc["id"])] = str(sc.get("edit_hash") or sc.get("spec_hash") or "")
    return out


def scene_thumbs(ctx: Any, scenes: list[dict[str, Any]], spans: list[tl.Span], late: list[Any]) -> list[dict[str, Any]]:
    """One late frame per scene as a 320×180 JPEG (about 15 KB), uploaded as a 24-hour working file."""
    out: list[dict[str, Any]] = []
    for k, (sp, frame) in enumerate(zip(spans, late)):
        sc = scenes[sp.index]
        if not sc.get("id"):
            continue
        p = ctx.scratch / f"thumb_{k:04d}.jpg"
        Image.fromarray(frame).resize(THUMB, Image.LANCZOS).save(p, quality=78)
        out.append({"scene_id": str(sc["id"]), "scene_idx": int(sc.get("idx") or 0), "path": ctx.upload(p, "scene_thumb", "image/jpeg")})
    return out


def _spans(data: dict[str, Any], scenes: list[dict[str, Any]]) -> tuple[list[tl.Span], float]:
    duration = float(data.get("duration") or 0)
    if duration <= 0:
        raise JobError("bad_input", "no voiceover length")
    return tl.spans([float(s.get("t0") or 0) for s in scenes], duration), duration


def sample(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """The first ~2 minutes in full final quality (STOP 2). 'Photo missing' placeholders are allowed here only."""
    scenes = _scenes(data)
    spans, duration = _spans(data, scenes)
    t_end = float(data["t_end"]) if isinstance(data.get("t_end"), (int, float)) else tl.sample_end(data.get("pauses") or [], [float(s.get("t0") or 0) for s in scenes], duration)
    cut = tl.cut_at(spans, tl.frame_of(t_end))
    ctx.progress(3, "Getting the photos and the voice ready", force=True)
    pic = _picture(ctx, data, scenes, cut, True, "Drawing scenes")
    return _finish(ctx, data, "sample", pic.path, pic.frames, scenes, cut, t_end, pic.drawn, pic.reused)


def full(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """The full film; or, with `part`, one half of a film over 20 minutes (picture only, joined by render.join)."""
    scenes = _scenes(data)
    spans, duration = _spans(data, scenes)
    part = data.get("part") if isinstance(data.get("part"), dict) else None
    if part:
        a, b = int(part.get("scene_from", 0)), int(part.get("scene_to", len(spans)))
        mine = spans[a:b]
        if not mine:
            raise JobError("bad_input", "empty part")
        pic = _picture(ctx, data, scenes, mine, False, f"Drawing scenes (part {int(part.get('no', 1))} of 2)")
        ctx.progress(95, "Saving this half", force=True)
        path = ctx.upload(pic.path, "render_part", "video/mp4")
        return {"render_id": data.get("render_id"), "kind": "full", "part": int(part.get("no", 1)), "part_path": path, "frames": pic.frames, "scenes_drawn": pic.drawn, "scenes_reused": pic.reused}
    pic = _picture(ctx, data, scenes, spans, False, "Drawing scenes")
    return _finish(ctx, data, "full", pic.path, pic.frames, scenes, spans, duration, pic.drawn, pic.reused)


def join(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Joins the two halves of a long film, then the sound pass, checks and contact sheet."""
    scenes = _scenes(data)
    spans, duration = _spans(data, scenes)
    keys = [str(k) for k in (data.get("parts") or [])]
    if len(keys) != 2:
        raise JobError("bad_input", "two parts needed")
    ctx.progress(5, "Joining the two halves", force=True)
    files = _fetcher(ctx, data)(keys)
    if len(files) != 2:
        raise JobError("asset_missing", "a half is missing")
    picture = encode.concat([Path(files[k]) for k in keys], ctx.scratch / "picture.mp4")
    frames = sum(s.frames for s in spans)
    return _finish(ctx, data, "full", picture, frames, scenes, spans, duration, 0, len(spans))


def texts_of(scenes: list[dict[str, Any]]) -> list[str]:
    return [t for s in scenes for t in on_screen_texts(s)]


def contact_sheet(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """'More frames' on the Check tab: one late frame per scene, 16 at a time, from the finished video."""
    scenes = _scenes(data)
    spans, _ = _spans(data, scenes)
    page = max(0, int(data.get("page") or 0))
    t_end = float(data.get("t_end") or 0)
    if t_end > 0:
        spans = tl.cut_at(spans, tl.frame_of(t_end))
    chosen = spans[page * 16 : (page + 1) * 16]
    if not chosen:
        raise JobError("bad_input", "no scenes on this page")
    ctx.progress(10, "Getting the video", force=True)
    video = _fetcher(ctx, data)(["video"]).get("video")
    if not video:
        raise JobError("asset_missing", "the video was deleted")
    times = [round(qc.late_frame(sp) / tl.FPS, 3) for sp in chosen]
    ctx.progress(40, f"Making frames — {len(times)} scenes", force=True)
    out = qc.frames_at(ctx, Path(video), times, spans, scenes, data, sheet=False)
    return {"render_id": data.get("render_id"), "page": page, "pages": (len(spans) + 15) // 16, **out}


STILL_AT = (("start", 0.12), ("middle", 0.5), ("end", 0.92))


def scene_stills(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """"Preview this scene" (Phase 10): three stills (start, middle, end) of one scene, for any look, without encoding.

    The scene's photos and the recordings it shows are fetched; a missing photo shows the quiet placeholder.
    """
    from ..render import pipeline
    from ..render.engines import make, scene_frames

    if data.get("variant") == "shorts.still":
        # Phase 14: the Look panel's 9:16 still of a Shorts moment (framed from the finished video, not redrawn).
        from .shorts import still

        return still(ctx, data)
    sc = data.get("scene")
    if not isinstance(sc, dict):
        raise JobError("bad_input", "no scene")
    t0, t1 = float(sc.get("t0") or 0), float(sc.get("t1") or 0)
    if t1 <= t0:
        t1 = t0 + float(data.get("seconds") or 4.0)
    sc = {**sc, "t0": t0, "t1": t1}
    frames = scene_frames(sc)
    args = _engine_args(data, True)
    fetch = _fetcher(ctx, data)
    ctx.progress(10, "Getting the scene's photos and recordings", force=True)
    if not pipeline.scene_is_recording(sc):
        args.files.update(fetch(pipeline.needed_files(sc)))
    pipeline.prepare_footage([sc], args, fetch)
    ctx.progress(40, "Drawing three stills", force=True)
    eng = make(args.project())
    prep = eng.prepare(sc, frames)
    step = eng.draw_step(prep)
    out = []
    for name, at in STILL_AT:
        i = min(frames - 1, int(frames * at))
        i -= i % step
        p = ctx.scratch / f"still_{name}.jpg"
        Image.fromarray(eng.frame(prep, i)).resize((960, 540), Image.LANCZOS).save(p, quality=85)
        out.append({"at": name, "t": round(i / tl.FPS, 3), "path": ctx.upload(p, "scene_still", "image/jpeg")})
    return {"scene_id": sc.get("id"), "look": args.look, "stills": out}


def remix(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Phase 12: only the sound changed (music on/off, its level or fades, sound effects). The finished video's picture
    is copied untouched (stream copy), the sound is made again in the one audio pass and mastered to −14 LUFS /
    −1.5 dBTP (rule 16), and the automatic checks run again on the new file."""
    scenes = _scenes(data)
    spans, duration = _spans(data, scenes)
    kind = "sample" if data.get("kind") == "sample" else "full"
    t_end = duration
    if kind == "sample":
        t_end = float(data.get("t_end") or 0)
        if t_end <= 0:
            raise JobError("bad_input", "no sample end")
        spans = tl.cut_at(spans, tl.frame_of(t_end))
    ctx.progress(5, "Getting the finished video", force=True)
    video = _fetcher(ctx, data)(["video"]).get("video")
    if not video:
        raise JobError("asset_missing", "the video was deleted")
    picture = encode.copy_picture(Path(video), ctx.scratch / "picture.mp4")
    frames = sum(s.frames for s in spans)
    have = encode.frame_count(picture)
    if have and abs(have - frames) > 1:
        raise JobError("bad_input", "the scenes changed since this video was built")
    ctx.progress(30, "Making the sound again", force=True)
    out = _finish_sound_only(ctx, data, kind, picture, frames, scenes, spans)
    return {"render_id": data.get("render_id"), "kind": kind, "t_end": round(t_end, 3), "remix": True, "scene_hashes": scene_hashes(scenes, spans), **out}


def _finish_sound_only(ctx: Any, data: dict[str, Any], kind: str, picture: Path, frames: int, scenes: list[dict[str, Any]], spans: list[tl.Span]) -> dict[str, Any]:
    seconds = frames / tl.FPS
    sound = _sound(ctx, data, seconds, scenes, spans)
    ctx.progress(70, "Joining the picture and the new sound", force=True)
    out = encode.mux(picture, sound, ctx.scratch / ("sample.mp4" if kind == "sample" else "video.mp4"))
    ctx.progress(85, "Checking the video", force=True)
    checks = qc.run(out, scenes, spans, data, kind)
    checks.pop("_late_frames", None)
    ctx.progress(95, "Saving the video", force=True)
    path = ctx.upload(out, "render_sample" if kind == "sample" else "render_full", "video/mp4")
    return {"video_path": path, "bytes": out.stat().st_size, "frames_total": frames, "scenes_drawn": 0, "scenes_reused": len(spans), **checks}
