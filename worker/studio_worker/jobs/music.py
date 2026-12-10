"""Phase 9 music jobs (background music is optional and OFF by default for every project).

- music.ingest: reads an uploaded track (MP3 / WAV / M4A) — length and loudness. Free.
- music.generate: an instrumental track from ElevenLabs Music (`POST /v1/music`), 30–120 s. Paid (rule 4): the app
  reserves the ₹ cost before the job and settles the real cost after; the prompt goes through the content check
  here as well as in the app. MUSIC_MOCK=1 makes a simple synthetic tune instead (local work and tests).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Callable

import httpx
import numpy as np

from ..common.errors import JobError
from ..llm.content_rules import find_hits
from ..render import audio
from ..align.measure import loudness
from ..voice import audio as va
from ..voice import http_util

MUSIC_URL = "https://api.elevenlabs.io/v1/music"
KEY = "elevenlabs_api_key"
MIN_SECONDS, MAX_SECONDS = 30, 120

# Tests swap this for a client on a mock transport (recorded answers only, no live calls).
HTTP_FACTORY: Callable[[], httpx.Client] | None = None


def _probe(path: Path) -> dict[str, Any]:
    x = audio.load(path)
    seconds = len(x) / audio.RATE
    if seconds < 1.0 or not np.any(np.abs(x) > 1e-4):
        raise JobError("music_unreadable", "track is empty")
    return {"duration_seconds": round(seconds, 2), "lufs": loudness(path).lufs}


def ingest(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    urls = data.get("file_urls") or {}
    if not urls.get("track"):
        raise JobError("bad_input", "no track")
    ext = str(data.get("ext") or "mp3").lower()
    ctx.progress(20, "Reading the music track", force=True)
    try:
        src = ctx.download(str(urls["track"]), f"track.{ext if ext in ('mp3', 'wav', 'm4a') else 'mp3'}")
        info = _probe(src)
    except JobError as e:
        if e.code in ("audio_unreadable", "music_unreadable"):
            raise JobError("music_unreadable", "could not read the track") from e
        raise
    return {"track_id": data.get("track_id"), **info}


def _mock_track(seconds: float, path: Path) -> Path:
    t = np.arange(int(seconds * audio.RATE)) / audio.RATE
    notes = [220.0, 277.18, 329.63, 277.18]
    f = np.array([notes[int(x * 2) % 4] for x in t])
    x = 0.2 * np.sin(2 * np.pi * np.cumsum(f) / audio.RATE) * (0.6 + 0.4 * np.sin(2 * np.pi * 0.5 * t) ** 2)
    va.write_wav(path, x.astype(np.float32))
    return path


def generate(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    prompt = str(data.get("prompt") or "").strip()[:1000]
    if len(prompt) < 3:
        raise JobError("bad_input", "no prompt")
    if find_hits(prompt):
        raise JobError("content_blocked", "prompt hit a content rule")
    seconds = int(min(MAX_SECONDS, max(MIN_SECONDS, int(data.get("seconds") or 60))))
    price = float(data.get("price_usd_per_minute") or 0.5)
    ctx.progress(10, "Making the music track", force=True)
    from ..common import pretend

    if os.environ.get("MUSIC_MOCK") == "1" or pretend.on():
        path = _mock_track(seconds, ctx.scratch / "music.wav")
    else:
        http = HTTP_FACTORY() if HTTP_FACTORY is not None else httpx.Client(timeout=httpx.Timeout(240.0, connect=15.0))
        with http:
            res = http_util.post(
                http,
                MUSIC_URL,
                "ElevenLabs Music",
                params={"output_format": "mp3_44100_128"},
                headers={"xi-api-key": ctx.key(KEY), "accept": "audio/mpeg"},
                json={"prompt": f"{prompt}. Instrumental only, no vocals.", "music_length_ms": seconds * 1000, "force_instrumental": True},
            )
        path = ctx.scratch / "music.mp3"
        path.write_bytes(res.content)
    cost_usd = round(seconds / 60 * price, 4)
    ctx.usage.update({"cost_usd": cost_usd, "units": round(seconds / 60, 3), "unit_label": "minutes"})
    ctx.progress(70, "Checking the track", force=True)
    try:
        info = _probe(path)
    except JobError as e:
        raise JobError("music_unreadable", "the made track could not be read") from e
    ctx.progress(90, "Saving the track", force=True)
    stored = ctx.upload(path, "music_track", "audio/mpeg" if path.suffix == ".mp3" else "audio/wav")
    return {"track_id": data.get("track_id"), "path": stored, "cost_usd": cost_usd, **info}
