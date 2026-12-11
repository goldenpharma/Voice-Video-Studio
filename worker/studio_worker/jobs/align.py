"""Phase 5 jobs: voice.intake (check a voiceover and hear every word), align.run (time every sentence),
captions.preview (a 10-second caption sample) and voice.splice (replace one line's audio).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import numpy as np

from ..common.errors import JobError
from ..voice import audio
from ..align import measure
from ..align.srt import make_cues, to_srt
from ..align.transcribe import transcribe
from ..align.transcript import clean_transcript, fix_word


def _ext_of(url: str, default: str = ".bin") -> str:
    tail = url.split("?", 1)[0].rsplit("/", 1)[-1]
    return "." + tail.rsplit(".", 1)[-1].lower() if "." in tail else default


def _load_audio(ctx: Any, url: str, name: str) -> tuple[Path, np.ndarray]:
    path = ctx.download(url, name + _ext_of(url, ".audio"))
    try:
        samples = audio.decode_file(path)
    except JobError as exc:
        raise JobError("audio_unreadable", "could not read the audio") from exc
    if len(samples) < audio.RATE // 10:
        raise JobError("audio_unreadable", "the file holds no audio")
    return path, samples


def voice_intake(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Converts the voiceover, measures it (length, loudness, clipping, pauses) and hears every word with timings."""
    urls = data.get("file_urls") or {}
    if not urls.get("audio"):
        raise JobError("input_missing", "no voiceover file")
    language = "ta" if data.get("language") == "ta" else "en-US"
    ctx.progress(5, "Listening to the voiceover — 5%")
    _src, samples = _load_audio(ctx, urls["audio"], "voiceover")

    ctx.progress(12, "Listening to the voiceover — 12%", force=True)
    wav = audio.write_wav(ctx.scratch / "voiceover-48k.wav", samples)
    duration = audio.duration(samples)
    level = measure.loudness(wav)
    found, d_used = measure.pauses(wav, duration)
    longs = measure.long_silences(found, duration)
    # Fix 22: cuts may also land in the short quiet gaps the fixed -38 dB / 0.4 s rule misses.
    all_pauses = measure.merge_pauses(found, measure.quiet_runs(samples, audio.RATE))
    clips = measure.clip_points(samples, audio.RATE)
    ctx.progress(25, "Listening to the voiceover — 25%", force=True)
    wav_path = ctx.upload(wav, "voiceover_wav", "audio/wav")
    # Phase 12: the editor's waveform (20 points a second) as a small file, so the browser never downloads the WAV to draw it.
    from .peaks import write_peaks

    peaks_path = write_peaks(ctx, samples, "voice-peaks", "voice_peaks")

    def heard(frac: float) -> None:
        pct = 30 + 65 * frac
        ctx.progress(pct, f"Listening to the voiceover — {int(pct)}%")

    ctx.progress(30, "Listening to the voiceover — 30%", force=True)
    words, model = transcribe(samples, language, heard)
    if not words:
        raise JobError("no_speech", "no words were heard")
    min_seconds = float(data.get("min_seconds") or 0)
    ctx.progress(97, "Writing the report", force=True)
    return {
        "voiceover_id": data.get("voiceover_id"),
        "wav_path": wav_path,
        "duration": duration,
        "lufs": level.lufs,
        "true_peak_db": level.true_peak_db,
        "pauses": [[s, e] for s, e in all_pauses],
        "pause_d": d_used,
        "long_silences": longs,
        "clip_points": clips,
        "peaks": audio.peaks(samples, 400),
        "peaks_path": peaks_path,
        "words": words,
        "text": " ".join(w["w"] for w in words),
        "language": language,
        "model": model,
        "too_short": bool(min_seconds and duration <= min_seconds),
        "summary": f"Voiceover is {int(duration // 60)}:{int(duration % 60):02d}.",
    }


def _brand_map(data: dict[str, Any]) -> dict[str, str]:
    raw = data.get("brand_map") or {}
    return {str(k): str(v) for k, v in raw.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(raw, dict) else {}


def align_run(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Times every sentence of the script against the heard words and snaps each cut into a pause."""
    from ..align.aligner import align

    script = str(data.get("script") or "")
    words = [w for w in (data.get("words") or []) if isinstance(w, dict)]
    pauses = [p for p in (data.get("pauses") or []) if isinstance(p, (list, tuple)) and len(p) == 2]
    duration = float(data.get("duration") or 0)
    if not script.strip():
        raise JobError("bad_input", "no script")
    if not words or duration <= 0:
        raise JobError("no_speech", "no heard words to match")
    language = "ta" if data.get("language") == "ta" else "en-US"
    audio_url = (data.get("file_urls") or {}).get("audio")
    if audio_url:  # fix 22: measure the short pauses again, so voiceovers checked before this fix get them too
        ctx.progress(10, "Finding the pauses in the voice")
        try:
            _src, samples = _load_audio(ctx, audio_url, "voiceover")
            pauses = [tuple(p) for p in measure.merge_pauses([tuple(p) for p in pauses], measure.quiet_runs(samples, audio.RATE))]
        except (JobError, OSError, httpx.HTTPError):
            pass  # the saved pauses still work
    ctx.progress(20, "Matching the voice to the script")
    result = align(script, words, pauses, duration, language, _brand_map(data), data.get("overrides") or {})
    ctx.progress(70, "Timing every sentence", force=True)
    terms = [str(t) for t in (data.get("brand_terms") or []) if isinstance(t, str)]
    clean = clean_transcript(script, terms)
    sub_words = [{**w, "w": fix_word(str(w["w"]), terms)} for w in result.words]
    srt_text = to_srt(make_cues(sub_words, duration=duration))
    ctx.progress(90, "Writing the subtitles", force=True)
    return {
        "voiceover_id": data.get("voiceover_id"),
        "script_version": data.get("script_version"),
        "sentences": result.sentences,
        "match_percent": result.match_percent,
        "heard_percent": result.heard_percent,
        "unmatched_runs": result.unmatched_runs,
        "chapters": result.chapters,
        "pauses": [[a, b] for a, b in result.pauses],
        "words": sub_words,
        "duration": duration,
        "clean_text": clean.text,
        "issues": clean.issues,
        "srt": srt_text,
        "summary": f"Timed {len(result.sentences)} sentences; matched {result.match_percent:g}% of words.",
    }


PREVIEW_SECONDS = 10.0


def captions_preview(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """A 10-second clip: plain background, the voice, captions in the chosen style."""
    from ..render.captions import CaptionStyle, render_preview

    urls = data.get("file_urls") or {}
    if not urls.get("audio"):
        raise JobError("input_missing", "no voiceover file")
    words = [w for w in (data.get("words") or []) if isinstance(w, dict) and "s" in w and "e" in w]
    if not words:
        raise JobError("bad_input", "no timed words")
    t0 = max(0.0, float(data.get("t0") or 0.0))
    seconds = max(2.0, min(PREVIEW_SECONDS, float(data.get("seconds") or PREVIEW_SECONDS)))
    style = CaptionStyle.from_config(data.get("style") or {}, data.get("options") or {})
    ctx.progress(10, "Getting the voice ready")
    path = ctx.download(urls["audio"], "voice" + _ext_of(urls["audio"], ".wav"))
    ctx.progress(30, "Drawing the captions", force=True)
    size = (1920, 1080) if not data.get("small") else (480, 270)
    out = render_preview(words, path, t0, seconds, style, ctx.scratch / "captions-preview.mp4", size=size)
    ctx.progress(90, "Saving the preview", force=True)
    preview_path = ctx.upload(out, "captions_preview", "video/mp4")
    return {"preview_path": preview_path, "style": data.get("style_slug"), "seconds": seconds, "summary": "Caption preview ready."}


XFADE = 0.02  # 20 ms crossfades at each join (Assumed A5.7)
LINE_LEAD = 0.12
LINE_TAIL = 0.2


def _trim_silence(samples: np.ndarray, floor_db: float = -40.0) -> np.ndarray:
    db = audio.frame_db(samples, 0.01)
    loud = np.flatnonzero(db > floor_db)
    if len(loud) == 0:
        return samples[:0]
    step = int(0.01 * audio.RATE)
    a = max(0, int(loud[0]) * step - step)
    b = min(len(samples), (int(loud[-1]) + 2) * step)
    return samples[a:b]


def crossfade_join(parts: list[np.ndarray], seconds: float = XFADE) -> np.ndarray:
    """Joins clips with a short overlap: the end of one fades out while the next fades in."""
    n = int(round(seconds * audio.RATE))
    out = parts[0].astype(np.float32)
    for nxt in parts[1:]:
        nxt = nxt.astype(np.float32)
        k = min(n, len(out), len(nxt))
        if k == 0:
            out = np.concatenate([out, nxt])
            continue
        ramp = np.linspace(0.0, 1.0, k, dtype=np.float32)
        mid = out[-k:] * (1.0 - ramp) + nxt[:k] * ramp
        out = np.concatenate([out[:-k], mid, nxt[k:]])
    return out


def voice_splice(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Replaces one sentence's audio: cut at the pauses around it, put the new line in with 20 ms crossfades."""
    urls = data.get("file_urls") or {}
    if not urls.get("audio"):
        raise JobError("input_missing", "no voiceover file")
    cut = data.get("cut") or []
    try:
        a, b = float(cut[0]), float(cut[1])
    except (TypeError, ValueError, IndexError) as exc:
        raise JobError("bad_input", "no cut points") from exc
    ctx.progress(10, "Getting the voiceover")
    _p, original = _load_audio(ctx, urls["audio"], "voiceover")
    total = audio.duration(original)
    if not (0 <= a < b <= total + 0.01):
        raise JobError("bad_input", "cut points outside the audio")

    ctx.progress(30, "Getting the new line", force=True)
    generate = data.get("generate") if isinstance(data.get("generate"), dict) else None
    if urls.get("line"):
        _lp, line = _load_audio(ctx, urls["line"], "line")
    elif generate:
        from ..voice.base import VoiceSettings, get_provider
        from .voice import Meter, synth_text

        provider = get_provider(str(generate.get("provider") or ""), keys=ctx.key)
        if provider.capabilities.paid:
            raise JobError("bad_input", "only free voices make a single line here")
        text = str(generate.get("text") or "").strip()
        if not text:
            raise JobError("bad_input", "no text for the line")
        line = synth_text(provider, text, str(generate.get("voice") or ""), VoiceSettings.from_input(generate.get("settings")), "en-US", Meter({}))
    else:
        raise JobError("bad_input", "no new line given")
    line = _trim_silence(line)
    if len(line) == 0:
        raise JobError("no_speech", "the new line is silent")

    ctx.progress(60, "Putting the new line in", force=True)
    ia, ib = int(round(a * audio.RATE)), int(round(b * audio.RATE))
    lead = np.zeros(int(LINE_LEAD * audio.RATE), dtype=np.float32)
    tail = np.zeros(int(LINE_TAIL * audio.RATE), dtype=np.float32)
    parts = [p for p in (original[:ia], np.concatenate([lead, line, tail]), original[ib:]) if len(p)]
    joined = crossfade_join(parts)
    wav = audio.write_wav(ctx.scratch / "voiceover-spliced.wav", joined)
    ctx.progress(85, "Saving the new voiceover", force=True)
    path = ctx.upload(wav, "voiceover", "audio/wav")
    return {
        "voiceover_id": data.get("voiceover_id"),
        "sentence_index": data.get("sentence_index"),
        "path": path,
        "duration": audio.duration(joined),
        "line_seconds": audio.duration(line),
        "summary": "Line replaced.",
    }
