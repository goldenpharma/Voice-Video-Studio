"""Phase 12: waveform peaks for the timeline editor (`audio.peaks`, CPU, free).

The editor draws the voice (and the music) from a small JSON file — 20 points a second, each the loudest sample in that
twentieth of a second (0–1, two decimals) — so the browser never downloads the full WAV just to draw it (keeps the
Supabase data transfer low). voice.intake makes the voice's file for new voiceovers; this job makes it for voiceovers
checked before Phase 12 and for music tracks. Files are 24-hour working files like the audio they describe (rule 6).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np

from ..common.errors import JobError
from ..render import audio

PER_SECOND = 20


def peaks_per_second(samples: np.ndarray, rate: int = audio.RATE, per_second: int = PER_SECOND) -> list[float]:
    """Loudest |sample| in every 1/per_second of a second, 0–1, two decimals (the last bucket may be short)."""
    if len(samples) == 0:
        return []
    step = max(1, rate // per_second)
    n = (len(samples) + step - 1) // step
    pad = np.zeros(n * step, dtype=np.float32)
    pad[: len(samples)] = np.abs(samples)
    return [round(min(1.0, float(v)), 2) for v in pad.reshape(n, step).max(axis=1)]


def write_peaks(ctx: Any, samples: np.ndarray, name: str, kind: str) -> str:
    """Writes {per_second, duration, peaks} and uploads it; returns the stored path."""
    body = {"per_second": PER_SECOND, "duration": round(len(samples) / audio.RATE, 3), "peaks": peaks_per_second(samples)}
    p = Path(ctx.scratch) / f"{name}.json"
    p.write_text(json.dumps(body, separators=(",", ":")), encoding="utf-8")
    return ctx.upload(p, kind, "application/json")


def audio_peaks(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    urls = data.get("file_urls") or {}
    if not urls.get("voice") and not urls.get("music"):
        raise JobError("input_missing", "no audio to draw")
    out: dict[str, Any] = {"voiceover_id": data.get("voiceover_id"), "track_id": data.get("track_id")}
    for key, kind in (("voice", "voice_peaks"), ("music", "music_peaks")):
        url = urls.get(key)
        if not url:
            continue
        ctx.progress(20 if key == "voice" else 60, "Drawing the voice wave" if key == "voice" else "Drawing the music wave", force=True)
        local = ctx.download(str(url), f"{key}{Path(str(url).split('?', 1)[0]).suffix[:6] or '.bin'}")
        out[f"{key}_peaks_path"] = write_peaks(ctx, audio.load(Path(local)), f"{key}-peaks", kind)
    return out
