"""Job registry: type -> handler(ctx, input) -> result dict. Later phases add their modules here."""

from __future__ import annotations

from typing import Any, Callable

from . import ai, align, assets, llm, music, render, research, scenes, system, voice

Handler = Callable[[Any, dict[str, Any]], dict[str, Any]]

REGISTRY: dict[str, Handler] = {
    "system.ping": system.ping,
    "system.gpu_check": system.gpu_check,
    "voice.generate": voice.generate,
    "voice.redo_chunk": voice.redo_chunk,
    "voice.preview": voice.preview,
    "voice.clone_check": voice.clone_check,
    "voice.list_remote": voice.list_remote,
    "voice.key_test": voice.key_test,
    "voice.intake": align.voice_intake,
    "align.run": align.align_run,
    "captions.preview": align.captions_preview,
    "voice.splice": align.voice_splice,
    "llm.angles": llm.angles,
    "llm.titles": llm.titles,
    "llm.script_part": llm.script_part,
    "llm.rewrite_line": llm.rewrite_line,
    "llm.fact_list": llm.fact_list,
    "llm.fact_check": llm.fact_check,
    "llm.key_test": llm.key_test,
    "research.transcripts": research.transcripts,
    "research.similarity": research.similarity,
    "llm.scene_plan": scenes.scene_plan,
    "llm.scene_redo": scenes.scene_redo,
    "asset.ingest": assets.ingest,
    "asset.treat": assets.treat,
    "asset.auto_pick": assets.auto_pick,
    "render.sample": render.sample,
    "render.full": render.full,
    "render.join": render.join,
    "render.contact_sheet": render.contact_sheet,
    "render.scene_stills": render.scene_stills,
    "music.generate": music.generate,
    "music.ingest": music.ingest,
    "ai.picture": ai.picture,
    "ai.clip": ai.clip,
    "ai.key_test": ai.key_test,
}

# Which pool each job runs on (matches web/src/lib/job-types.ts). Voice jobs for paid providers are sent to
# the CPU pool by the app (the request's `compute` wins); this is the default for each type.
COMPUTE: dict[str, str] = {
    "system.ping": "cpu",
    "system.gpu_check": "gpu",
    "voice.generate": "gpu",
    "voice.redo_chunk": "gpu",
    "voice.preview": "gpu",
    "voice.clone_check": "gpu",
    "voice.list_remote": "cpu",
    "voice.key_test": "cpu",
    "voice.intake": "gpu",
    "align.run": "cpu",
    "captions.preview": "cpu",
    "voice.splice": "cpu",
    "llm.angles": "cpu",
    "llm.titles": "cpu",
    "llm.script_part": "cpu",
    "llm.rewrite_line": "cpu",
    "llm.fact_list": "cpu",
    "llm.fact_check": "cpu",
    "llm.key_test": "cpu",
    "research.transcripts": "cpu",
    "research.similarity": "cpu",
    "llm.scene_plan": "cpu",
    "llm.scene_redo": "cpu",
    "asset.ingest": "cpu",
    "asset.treat": "cpu",
    "asset.auto_pick": "cpu",
    "render.sample": "cpu",
    "render.full": "cpu",
    "render.join": "cpu",
    "render.contact_sheet": "cpu",
    "render.scene_stills": "cpu",
    "music.generate": "cpu",
    "music.ingest": "cpu",
    "ai.picture": "cpu",
    "ai.clip": "cpu",
    "ai.key_test": "cpu",
}
