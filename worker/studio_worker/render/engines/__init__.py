"""Render engine interface (set in Phase 9, formalised in Phase 10).

One module per look in `engines/<look>.py`. The plan's interface:

    prepare(project) -> ctx                          # once per job (fonts, footage, map shapes, headers)
    frame(scene, local_t, progress, ctx) -> RGB array  # H×W×3 uint8, local_t in seconds inside the scene

Inside, every engine is a class with the same small surface, which the shared pipeline (pipeline.py) drives:

    look, version                     # version goes into the scene cache key
    prepare(scene, frames) -> prep    # draws a scene's layers once
    frame(prep, i) -> RGB array       # frame i (30 fps) of that scene
    draw_step(prep) -> 1 | 2          # 2 = drawn at 15 fps and each frame written twice (cards look, A10.4)

The pipeline does the timeline maths, scene files, caching, audio and the quality check. `ai_picture`, `ai_clip` and
`recording` scenes are handled by shared code (engines/shared.py) so any look can use them. No engine ever draws
labels like "AI illustration" (rule 3): only the scene's own text.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np
from PIL import Image

from ..timeline import FPS

LOOKS = ("doodle", "cards", "maps", "painted")


class Engine(Protocol):
    look: str
    version: str

    def prepare(self, scene: dict[str, Any], frames: int) -> Any: ...

    def frame(self, prep: Any, i: int) -> np.ndarray: ...

    def draw_step(self, prep: Any) -> int: ...


@dataclass
class Project:
    """Everything an engine needs about the project, once per job."""

    look: str = "doodle"
    channel_name: str = ""
    chapters: list[dict[str, Any]] = field(default_factory=list)
    character_style: str = "stick"
    files: dict[str, str] = field(default_factory=dict)  # file key → local path (photos, recordings)
    allow_missing: bool = False  # the 2-minute sample may show "Photo missing"; the full film may not
    sides: list[dict[str, Any]] = field(default_factory=list)  # cards look: A/B/C with sections and close-ups
    footage: dict[str, str] = field(default_factory=dict)  # side slot → folder of 15 fps frames (footage.py)


def make(project: Project) -> Engine:
    if project.look == "cards":
        from .cards import CardsEngine

        return CardsEngine(project)
    if project.look == "maps":
        from .maps import MapsEngine

        return MapsEngine(project)
    if project.look == "painted":
        from .painted import PaintedEngine

        return PaintedEngine(project)
    from .doodle import DoodleEngine

    return DoodleEngine(project.channel_name, project.chapters, project.character_style, project.files, project.allow_missing, footage=project.footage)


def version(look: str) -> str:
    if look == "cards":
        from .cards import ENGINE_VERSION as v
    elif look == "maps":
        from .maps import ENGINE_VERSION as v
    elif look == "painted":
        from .painted import ENGINE_VERSION as v
    else:
        from .doodle import ENGINE_VERSION as v
    return v


# ---------------------------------------------------------------- the plan's functional interface


@dataclass
class Ctx:
    engine: Engine
    prepared: dict[tuple[str, int], Any] = field(default_factory=dict)


def prepare(project: Project) -> Ctx:
    return Ctx(make(project))


def scene_frames(scene: dict[str, Any]) -> int:
    return max(1, int(round(float(scene.get("t1") or 0) * FPS)) - int(round(float(scene.get("t0") or 0) * FPS)))


def frame(scene: dict[str, Any], local_t: float, progress: float | None, ctx: Ctx) -> np.ndarray:
    """One frame of `scene` at `local_t` seconds (progress 0–1 is implied by local_t; it is accepted for symmetry)."""
    frames = scene_frames(scene)
    key = (str(scene.get("id", "")), frames)
    if key not in ctx.prepared:
        ctx.prepared[key] = ctx.engine.prepare(scene, frames)
    prep = ctx.prepared[key]
    i = min(frames - 1, max(0, int(round(local_t * FPS))))
    step = ctx.engine.draw_step(prep)
    return ctx.engine.frame(prep, i - i % step)


def stills(engine: Engine, scenes: list[dict[str, Any]], spans: list[Any], times: list[float]) -> list[Image.Image]:
    """Stills mode: the given timestamps (seconds) as images without encoding (owner's skill), for any look."""
    out: list[Image.Image] = []
    cache: dict[int, Any] = {}
    for t in times:
        f = int(round(t * FPS))
        span = next((s for s in spans if s.f0 <= f < s.f1), spans[-1])
        if span.index not in cache:
            cache[span.index] = engine.prepare(scenes[span.index], span.frames)
        i = min(span.frames - 1, max(0, f - span.f0))
        i -= i % engine.draw_step(cache[span.index])
        out.append(Image.fromarray(engine.frame(cache[span.index], i)))
    return out


# ---------------------------------------------------------------- on-screen text (spelling and label checks)

_TEXT_KEYS = ("big", "sub", "title", "top", "quote", "label", "line", "date", "source", "source_line", "caption", "amount", "text", "user", "head", "chip", "score", "note", "time", "status", "place", "small", "name", "quote_by")


def _walk(v: Any, out: list[str], key: str = "") -> None:
    if isinstance(v, str):
        if key in _TEXT_KEYS or key == "items" or key == "badges":
            out.append(v)
    elif isinstance(v, list):
        for x in v:
            _walk(x, out, key)
    elif isinstance(v, dict):
        for k, x in v.items():
            _walk(x, out, k)


def on_screen_texts(scene: dict[str, Any]) -> list[str]:
    """Every piece of text a scene puts on screen, for any look (the doodle look keeps its own exact list)."""
    from .doodle import on_screen_texts as doodle_texts

    kind = str(scene.get("kind") or "")
    if kind in ("doodle", "text_card", "timeline", "money_photo"):
        return doodle_texts(scene)
    spec = scene.get("spec") if isinstance(scene.get("spec"), dict) else {}
    out: list[str] = []
    for k, v in spec.items():
        if k in ("photo_query", "a_query", "b_query", "prompt", "notes", "regions", "sfx", "section", "side", "crop", "style"):
            if k == "notes" and isinstance(v, list):
                _walk(v, out, "text")
            continue
        _walk(v, out, k)
    return [t for t in out if t.strip()]
