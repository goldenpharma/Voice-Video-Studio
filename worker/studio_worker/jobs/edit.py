"""Phase 13 jobs — Edit by text.

- edit.ingest  (gpu): probe, every word with timings (fillers kept), silence map and pauses, browser proxy, poster,
  waveform peaks and the file's fingerprint.
- edit.export  (cpu): cuts the ORIGINAL file by the keep ranges (frame-accurate re-encode in chunks of 100 ranges),
  10 ms audio crossfades at every join, optional burned captions, one mastering pass (−14 LUFS, −1.5 dBTP), checks
  picture = sound within 50 ms (rule 16) and writes the SRT re-timed to the edited film.
- edit.revoice (gpu/cpu by voice): one sentence with a Phase 4 voice, checked like a paragraph, loudness-matched to
  the 5 s of speech around it (±1 dB).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from ..common.errors import JobError
from ..edit import media
from ..edit.fillers_data import fillers_for
from ..edit.ranges import mark_fillers

# Steers the speech model to write down "um" and "uh" instead of dropping them (Phase 13 plan).
FILLER_PROMPT = "Umm, let me think, like, hmm... Okay, uh, here's what I, you know, mean."


def _ext_of(url: str, default: str = ".bin") -> str:
    tail = url.split("?", 1)[0].rsplit("/", 1)[-1]
    return "." + tail.rsplit(".", 1)[-1].lower()[:6] if "." in tail else default


def _minutes(seconds: float) -> int:
    return max(1, int(round(seconds / 60)))


def ingest(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    from ..align.transcribe import transcribe
    from ..render import audio as raudio
    from ..voice import audio as vaudio
    from .peaks import write_peaks

    urls = data.get("file_urls") or {}
    if not urls.get("source"):
        raise JobError("input_missing", "no recording")
    language = "ta" if data.get("language") == "ta" else "en-US"
    ctx.progress(2, "Getting the recording", force=True)
    src = ctx.download(str(urls["source"]), "source" + _ext_of(str(urls["source"])))
    info = media.probe(Path(src))
    if not info["has_audio"]:
        raise JobError("no_speech", "the recording has no sound")
    fp = media.fingerprint(Path(src))
    ctx.progress(5, "Reading the sound", force=True)
    samples = raudio.load(Path(src))
    if len(samples) < raudio.RATE // 10:
        raise JobError("no_speech", "the recording has no sound")
    duration = info["duration"] or round(len(samples) / raudio.RATE, 3)
    total_min = _minutes(duration)

    def heard(frac: float) -> None:
        done = min(total_min, int(frac * duration / 60))
        ctx.progress(8 + 70 * frac, f"Listening — {done} of {total_min} minute{'s' if total_min != 1 else ''}")

    ctx.progress(8, f"Listening — 0 of {total_min} minute{'s' if total_min != 1 else ''}", force=True)
    raw, model = transcribe(samples, language, heard, initial_prompt=FILLER_PROMPT if language == "en-US" else None)
    if not raw:
        raise JobError("no_speech", "no words were heard")
    words = [{"w": str(w["w"]), "s": round(float(w["s"]), 3), "e": round(float(w["e"]), 3)} for w in raw]
    words = mark_fillers(words, fillers_for(language))

    ctx.progress(80, "Finding the pauses", force=True)
    wav = vaudio.write_wav(ctx.scratch / "sound.wav", samples)
    pauses = media.word_pauses(words, media.silence_map(wav, duration), duration)
    wav.unlink(missing_ok=True)
    peaks_path = write_peaks(ctx, samples, "edit-peaks", "edit_peaks")
    del samples

    ctx.progress(84, "Making a preview copy for the browser", force=True)
    proxy = media.make_proxy(Path(src), bool(info["has_video"]), ctx.scratch)
    proxy_path = ctx.upload(proxy, "edit_proxy", "video/mp4" if proxy.suffix == ".mp4" else "audio/mp4")
    poster_path = None
    if info["has_video"]:
        p = media.poster(Path(src), duration, ctx.scratch)
        if p:
            poster_path = ctx.upload(p, "edit_poster", "image/jpeg")
    ctx.progress(98, "Writing the transcript", force=True)
    return {
        "edit_id": data.get("edit_id"),
        "duration": duration,
        "has_video": info["has_video"],
        "width": info["width"],
        "height": info["height"],
        "fps": info["fps"],
        "fingerprint": fp,
        "words": words,
        "pauses": pauses,
        "proxy_path": proxy_path,
        "poster_path": poster_path,
        "peaks_path": peaks_path,
        "language": language,
        "model": model,
        "summary": f"{len(words)} words heard in {int(duration // 60)}:{int(duration % 60):02d}.",
    }


def _np(x: Any) -> np.ndarray:
    return np.asarray(x, dtype=np.float32)
