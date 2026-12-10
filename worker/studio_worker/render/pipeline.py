"""Rendering plan (Phase 9): scenes → cached scene files → joined picture → one audio pass → MP4.

- Frame spans come from timeline.py (rounded on the whole timeline). The sample is cut at its end frame.
- Each scene is rendered to its own small H.264 file on the worker cache, keyed by the scene's content (engine
  version, spec, attached assets and their treatment, frame count, chapter label, character style). "Build again"
  redraws only scenes whose key changed; the rest are reused (counted in the result).
- Scenes are drawn in parallel on the CPU pool (one process per core, up to 8), each piping raw RGB frames into ffmpeg.
- Scene files are joined with stream copy; then ONE audio pass (audio.py) and the mux.
- Cache files are deleted 24 hours after they were made (rule 6, hourly purge of the cache volume).
"""

from __future__ import annotations

import hashlib
import json
import multiprocessing
import os
import tempfile
from concurrent.futures import FIRST_COMPLETED, Future, ProcessPoolExecutor, wait
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from ..common.errors import JobCancelled, JobError
from . import encode
from . import engines
from .engines.doodle import AssetMissing, chapter_label
from .timeline import FPS, Span


def cache_root() -> Path:
    env = os.environ.get("WORKER_RENDER_CACHE")
    if env:
        return Path(env)
    scratch = os.environ.get("WORKER_SCRATCH_DIR")
    return (Path(scratch) if scratch else Path(tempfile.gettempdir()) / "dhamaka-scratch").parent / "render-scenes"


def procs() -> int:
    env = os.environ.get("WORKER_RENDER_PROCS")
    if env and env.isdigit():
        return max(1, int(env))
    try:  # the CPUs this process may use (a container or taskset can allow fewer than the machine has)
        n = len(os.sched_getaffinity(0))
    except (AttributeError, OSError):
        n = os.cpu_count() or 1
    return max(1, min(8, n))


@dataclass
class EngineArgs:
    channel_name: str
    chapters: list[dict[str, Any]]
    character_style: str
    files: dict[str, str]
    allow_missing: bool
    look: str = "doodle"
    sides: list[dict[str, Any]] | None = None
    footage: dict[str, str] | None = None

    def project(self) -> engines.Project:
        return engines.Project(self.look, self.channel_name, self.chapters, self.character_style, self.files, self.allow_missing, self.sides or [], self.footage or {})

    def engine(self) -> engines.Engine:
        return engines.make(self.project())


def _sides_key(args: EngineArgs) -> list[Any]:
    """What of the sides a cards scene depends on (names, colours, sections, close-ups, which recording)."""
    return [{k: s.get(k) for k in ("slot", "name", "colour", "asset_id", "sections", "crops")} for s in (args.sides or [])]


def scene_key(scene: dict[str, Any], frames: int, args: EngineArgs) -> str:
    chapters = {int(c.get("no", 0)): str(c.get("title", "")) for c in args.chapters}
    ch = int(scene.get("chapter_no") or 1)
    slots = {k: {f: v.get(f) for f in ("asset_id", "made", "crop", "gate", "max_draw_width")} for k, v in sorted((scene.get("slots") or {}).items()) if isinstance(v, dict)}
    parts: list[Any] = [engines.version(args.look), scene.get("kind"), scene.get("spec"), scene.get("id"), slots, frames, chapter_label(ch, chapters.get(ch, "")), args.channel_name, args.character_style, args.allow_missing]
    if args.look != "doodle":
        parts += [args.look, _sides_key(args)]
    elif scene.get("kind") == "recording":
        parts += [_sides_key(args)]
    blob = json.dumps(parts, sort_keys=True, default=str)
    return hashlib.sha1(blob.encode("utf-8")).hexdigest()[:24]


def scene_is_recording(scene: dict[str, Any]) -> bool:
    return str(scene.get("kind") or "") == "recording"


def scene_uses_footage(scene: dict[str, Any]) -> bool:
    """Recordings and AI clips are read as extracted frames (footage.py), not downloaded as files per scene."""
    return str(scene.get("kind") or "") in ("recording", "ai_clip")


def needed_files(scene: dict[str, Any]) -> list[str]:
    return [str(v["file"]) for v in (scene.get("slots") or {}).values() if isinstance(v, dict) and v.get("file")]


def _draw_scene(task: tuple[dict[str, Any], int, EngineArgs, str]) -> tuple[str, int, str]:
    """Runs in a worker process. Returns ("ok", idx, path) or ("error", idx, code)."""
    scene, frames, args, out = task
    idx = int(scene.get("idx") or 0)
    tmp = Path(out + f".part{os.getpid()}.mp4")
    writer = None
    try:
        eng = args.engine()
        prep = eng.prepare(scene, frames)
        writer = encode.FrameWriter(tmp)
        step = max(1, int(eng.draw_step(prep)))
        last = None
        for i in range(frames):
            if i % step == 0 or last is None:  # drawn at 30/step fps, each frame written `step` times
                last = eng.frame(prep, i - i % step)
            writer.write(last)
        writer.close()
        writer = None
        os.replace(tmp, out)
        return "ok", idx, out
    except AssetMissing:
        return "error", idx, "asset_missing"
    except Exception:  # noqa: BLE001 - the scene number is what the app needs
        return "error", idx, "render_scene_failed"
    finally:
        if writer is not None:
            writer.abort()
        tmp.unlink(missing_ok=True)


def footage_needs(scenes: list[dict[str, Any]], args: EngineArgs) -> dict[str, tuple[str, str]]:
    """footage name → (file key, cache key) for the recordings the given scenes show.

    Cards look: side slots ("A", "B", "C") from the sides list. Any look: a `recording` scene's own attached recording
    ("file:<key>"), unless it names a side, and an `ai_clip` scene's clip ("ai:<key>", full width).
    """
    from .engines.cards import footage_slots

    by_slot = {str(s.get("slot")): s for s in (args.sides or []) if s.get("file")}
    out: dict[str, tuple[str, str]] = {}
    for sc in scenes:
        spec = sc.get("spec") if isinstance(sc.get("spec"), dict) else {}
        kind = str(sc.get("kind") or "")
        slots = footage_slots(kind, spec) if args.look == "cards" or (kind == "recording" and spec.get("side")) else []
        for slot in slots:
            side = by_slot.get(slot)
            if side:
                out[slot] = (str(side["file"]), str(side.get("asset_id") or side["file"]))
        if kind == "ai_clip":
            main = (sc.get("slots") or {}).get("main") if isinstance(sc.get("slots"), dict) else None
            if isinstance(main, dict) and main.get("file"):
                out[f"ai:{main['file']}"] = (str(main["file"]), "ai-" + str(main.get("asset_id") or main["file"]))
        if kind == "recording" and not spec.get("side"):
            main = (sc.get("slots") or {}).get("main") if isinstance(sc.get("slots"), dict) else None
            if isinstance(main, dict) and main.get("file"):
                out[f"file:{main['file']}"] = (str(main["file"]), str(main.get("asset_id") or main["file"]))
    return out


def prepare_footage(scenes: list[dict[str, Any]], args: EngineArgs, fetch_files: Callable[[list[str]], dict[str, str]] | None) -> None:
    """Extracts (once, cached) the 15 fps frames of every recording the scenes show; fills args.footage."""
    from . import footage

    args.footage = dict(args.footage or {})
    for name, (file_key, cache_key) in footage_needs(scenes, args).items():
        hit = footage.cached(cache_key)
        if hit is None:
            local = (fetch_files([file_key]) if fetch_files else {}).get(file_key) or args.files.get(file_key)
            if not local:
                continue  # the engine shows a quiet panel in the sample, or refuses in the full film
            hit = footage.extract(Path(local), cache_key, width=footage.AI_WIDTH if name.startswith("ai:") else footage.WIDTH)
        args.footage[name] = str(hit)


@dataclass
class VideoResult:
    path: Path
    frames: int
    drawn: int
    reused: int


def render_video(
    scenes: list[dict[str, Any]],
    spans: list[Span],
    args: EngineArgs,
    work: Path,
    progress: Callable[[int, int], None],
    cancelled: Callable[[], bool],
    fail: Callable[[int, str], None],
    fetch_files: Callable[[list[str]], dict[str, str]] | None = None,
) -> VideoResult:
    """Draws (or reuses) every scene file in parallel, then joins them. `fail(idx, code)` is called before raising."""
    root = cache_root()
    root.mkdir(parents=True, exist_ok=True)
    plan: list[tuple[Span, Path, bool]] = []
    todo: list[tuple[Span, Path]] = []
    for sp in spans:
        path = root / f"{scene_key(scenes[sp.index], sp.frames, args)}.mp4"
        hit = path.exists() and path.stat().st_size > 0
        plan.append((sp, path, hit))
        if not hit:
            todo.append((sp, path))
    if todo and fetch_files is not None:
        wanted = sorted({f for sp, _ in todo for f in needed_files(scenes[sp.index]) if not scene_uses_footage(scenes[sp.index])})
        args.files.update(fetch_files(wanted))
    if todo:
        prepare_footage([scenes[sp.index] for sp, _ in todo], args, fetch_files)
    total = len(plan)
    done = total - len(todo)
    progress(done, total)
    if todo:
        ctx = multiprocessing.get_context("fork")
        with ProcessPoolExecutor(max_workers=min(procs(), len(todo)), mp_context=ctx) as pool:
            pending: set[Future[tuple[str, int, str]]] = {pool.submit(_draw_scene, (scenes[sp.index], sp.frames, args, str(path))) for sp, path in todo}
            try:
                while pending:
                    finished, pending = wait(pending, timeout=2.0, return_when=FIRST_COMPLETED)
                    if cancelled():
                        raise JobCancelled()
                    for fut in finished:
                        status, idx, val = fut.result()
                        if status != "ok":
                            fail(idx, val)
                            raise JobError(val, f"scene {idx}")
                        done += 1
                        progress(done, total)
            except BaseException:
                for f in pending:
                    f.cancel()
                pool.shutdown(wait=False, cancel_futures=True)
                raise
    joined = encode.concat([p for _, p, _ in plan], work / "picture.mp4")
    frames = sum(sp.frames for sp, _, _ in plan)
    return VideoResult(joined, frames, len(todo), total - len(todo))


def seconds_of(frames: int) -> float:
    return frames / FPS

