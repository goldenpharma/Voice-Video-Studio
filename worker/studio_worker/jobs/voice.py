"""Phase 4 voice jobs: voice.generate, voice.redo_chunk, voice.preview (clone_check, list_remote and key_test below).

Chunks are made in order. Each one is made, checked by the speech check (one automatic redo on a failed check,
then "Check this"), saved, and reported to the app as it changes, so the screen can show
"Making voice — paragraph 3 of 14" and each paragraph's state.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Callable

import numpy as np

from ..common.errors import JobError
from ..voice import audio
from ..voice.base import SynthResult, VoiceProvider, VoiceSettings, get_provider
from ..voice.chunking import split_paragraph
from ..voice.sample_check import check_sample
from ..voice.verify import SAME_AUDIO_NOTE, CheckResult, compare, duplicate_groups, get_transcriber

DEFAULT_PAUSE = 0.35  # Assumed A4.6
PREVIEW_SECONDS = 8.0
# Errors from the voice service that end the whole job at once (another paragraph would fail the same way).
FATAL_PROVIDER_CODES = ("bad_key", "missing_key", "model_missing", "provider_quota", "bad_input")


def _pause(data: dict[str, Any]) -> float:
    try:
        return max(0.2, min(0.8, float(data.get("pause", DEFAULT_PAUSE))))
    except (TypeError, ValueError):
        return DEFAULT_PAUSE


def _provider(ctx: Any, data: dict[str, Any]) -> VoiceProvider:
    sample = None
    urls = data.get("file_urls") or {}
    if urls.get("sample"):
        sample = str(ctx.download(urls["sample"], "sample" + _ext_of(urls["sample"])))
    return get_provider(str(data.get("provider") or ""), keys=ctx.key, sample_path=sample)


def _ext_of(url: str) -> str:
    tail = url.split("?", 1)[0].rsplit("/", 1)[-1]
    return "." + tail.rsplit(".", 1)[-1] if "." in tail else ".wav"


class Meter:
    """Counts characters sent to the voice service and works out the ₹ cost (Google: free characters first)."""

    def __init__(self, data: dict[str, Any]) -> None:
        pricing = data.get("pricing") or {}
        self.inr_per_char = float(pricing.get("inr_per_char") or 0)
        self.free_chars = max(0, int(pricing.get("free_chars") or 0))
        budget = data.get("char_budget")
        self.budget = int(budget) if budget is not None else None
        self.chars = 0

    def can_spend(self, chars: int) -> bool:
        return self.budget is None or self.chars + chars <= self.budget

    def add(self, chars: int) -> None:
        self.chars += max(0, chars)

    def cost_inr(self) -> float:
        billable = max(0, self.chars - self.free_chars)
        return round(billable * self.inr_per_char, 4)

    def usage(self) -> dict[str, Any]:
        return {"chars": self.chars, "units": self.chars, "unit_label": "characters", "cost_inr": self.cost_inr()}


def synth_text(provider: VoiceProvider, text: str, voice: str, settings: VoiceSettings, language: str, meter: Meter) -> np.ndarray:
    """Makes one chunk. Text longer than the provider takes in one call is split at sentence ends (same voice/settings)."""
    parts = split_paragraph(text, provider.capabilities.max_chars)
    clips: list[np.ndarray] = []
    for part in parts:
        result: SynthResult = provider.synthesize(part, voice, settings, language)
        meter.add(result.chars)
        clips.append(audio.decode(result.audio, result.fmt))
    if len(clips) == 1:
        return clips[0]
    return audio.join(clips, 0.12)[0]


class ChunkJob:
    """Shared by voice.generate and voice.redo_chunk."""

    def __init__(self, ctx: Any, data: dict[str, Any]) -> None:
        self.ctx = ctx
        self.data = data
        self.voice = str(data.get("voice") or "")
        self.language = "ta" if data.get("language") == "ta" else "en-US"
        self.settings = VoiceSettings.from_input(data.get("settings"))
        self.meter = Meter(data)
        self.provider = _provider(ctx, data)
        if self.language not in self.provider.capabilities.languages:
            raise JobError("bad_input", "this voice does not speak that language")
        self.transcribe: Callable[[np.ndarray, str], str] = get_transcriber(str(data.get("provider") or ""))

    def report(self, percent: float, message: str, idx: int, status: str, **extra: Any) -> None:
        self.ctx.progress(percent, message, detail={"chunk": {"idx": idx, "status": status, **extra}})

    def make_one(self, chunk: dict[str, Any], label: str, base: float, span: float) -> tuple[dict[str, Any], np.ndarray | None]:
        """Makes and checks one chunk (one automatic redo on a failed check). Returns its result and audio."""
        idx = int(chunk["idx"])
        spoken = str(chunk.get("spoken") or chunk.get("text") or "").strip()
        if not spoken:
            raise JobError("bad_input", "empty paragraph")
        attempt = 0
        samples: np.ndarray | None = None
        check: CheckResult | None = None
        provider_failures = 0
        while True:
            attempt += 1
            self.report(base, f"Making voice — {label}", idx, "making", attempt=attempt)
            try:
                samples = synth_text(self.provider, spoken, self.voice, self.settings, self.language, self.meter)
            except JobError as exc:
                if exc.code in FATAL_PROVIDER_CODES:
                    raise
                provider_failures += 1
                if provider_failures < 2:
                    continue  # one more try for this paragraph
                self.report(base + span, f"Making voice — {label}", idx, "failed", attempt=attempt)
                return {"idx": idx, "status": "failed", "attempt": attempt, "note": "The voice service did not answer."}, None
            self.report(base + span * 0.6, f"Checking {label}", idx, "checking", attempt=attempt)
            check = compare(spoken, self.transcribe(samples, self.language), self.language)
            if check.ok or attempt >= 2:
                break
            if not self.meter.can_spend(len(spoken)):
                break  # a paid redo would go past what was reserved; the member can press Redo (shown with its cost)
        assert samples is not None and check is not None
        path = self.save_chunk(idx, samples)
        status = "good" if check.ok else "check"
        out = {
            "idx": idx,
            "status": status,
            "attempt": attempt,
            "audio_path": path,
            "duration": audio.duration(samples),
            "md5": audio.md5(samples),
            "heard": check.heard[:2000],
            "match_percent": check.match_percent,
            "note": check.note,
        }
        self.report(base + span, f"Making voice — {label}", idx, status, match_percent=check.match_percent, note=check.note)
        return out, samples

    def save_chunk(self, idx: int, samples: np.ndarray) -> str:
        p = audio.write_wav(self.ctx.scratch / f"chunk-{idx}.wav", samples)
        return str(self.ctx.upload(p, "voice_chunk", "audio/wav"))

    def save_take(self, clips: list[np.ndarray]) -> dict[str, Any]:
        self.ctx.progress(94, "Joining the paragraphs", force=True)
        joined, starts = audio.join(clips, _pause(self.data))
        wav = audio.write_wav(self.ctx.scratch / "take.wav", joined)
        mp3 = audio.write_mp3(wav, self.ctx.scratch / "take.mp3")
        wav_path = self.ctx.upload(wav, "voice_wav", "audio/wav")
        mp3_path = self.ctx.upload(mp3, "voice_mp3", "audio/mpeg")
        return {"wav_path": wav_path, "mp3_path": mp3_path, "duration": audio.duration(joined), "peaks": audio.peaks(joined), "starts": starts}


def _flag_duplicates(results: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups = duplicate_groups({int(r["idx"]): str(r.get("md5") or "") for r in results})
    flagged = {i for g in groups for i in g}
    for r in results:
        if int(r["idx"]) in flagged and r.get("status") in ("good", "check"):
            r["status"] = "check"
            r["note"] = SAME_AUDIO_NOTE
    return results


def generate(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    chunks = sorted(list(data.get("chunks") or []), key=lambda c: int(c["idx"]))
    if not chunks:
        raise JobError("bad_input", "no paragraphs")
    job = ChunkJob(ctx, data)
    n = len(chunks)
    results: list[dict[str, Any]] = []
    clips: dict[int, np.ndarray] = {}
    for i, chunk in enumerate(chunks):
        out, samples = job.make_one(chunk, f"paragraph {i + 1} of {n}", 90.0 * i / n, 90.0 / n)
        results.append(out)
        if samples is not None:
            clips[out["idx"]] = samples
        ctx.usage = job.meter.usage()
    results = _flag_duplicates(results)
    take: dict[str, Any] = {}
    if len(clips) == n:
        take = job.save_take([clips[int(c["idx"])] for c in chunks])
    ctx.usage = job.meter.usage()
    good = sum(1 for r in results if r["status"] == "good")
    return {
        "take_id": data.get("take_id"),
        "chunks": results,
        **take,
        "chars": job.meter.chars,
        "summary": f"Voice made: {good} of {n} paragraphs checked good.",
    }


def redo_chunk(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Makes one chunk again and, when every other chunk's audio is given, joins the full take again."""
    chunk = data.get("chunk") or {}
    others = sorted(list(data.get("others") or []), key=lambda c: int(c["idx"]))
    total = int(data.get("total") or (len(others) + 1))
    job = ChunkJob(ctx, data)
    idx = int(chunk["idx"])
    out, samples = job.make_one(chunk, f"paragraph {idx + 1} of {total}", 0.0, 80.0)
    ctx.usage = job.meter.usage()
    take: dict[str, Any] = {}
    flags: list[dict[str, Any]] = []
    urls = data.get("file_urls") or {}
    if samples is not None and len(others) + 1 == total and all(urls.get(o["name"]) for o in others):
        ctx.progress(85, "Fetching the other paragraphs", force=True)
        clips: dict[int, np.ndarray] = {idx: samples}
        md5s: dict[int, str] = {idx: out["md5"]}
        for o in others:
            p: Path = ctx.download(urls[o["name"]], f"{o['name']}.wav")
            clips[int(o["idx"])] = audio.decode_file(p)
            md5s[int(o["idx"])] = audio.md5(clips[int(o["idx"])])
        for group in duplicate_groups(md5s):
            if idx in group:
                out["status"] = "check"
                out["note"] = SAME_AUDIO_NOTE
                flags.extend({"idx": i, "note": SAME_AUDIO_NOTE} for i in group if i != idx)
        take = job.save_take([clips[i] for i in sorted(clips)])
    return {"take_id": data.get("take_id"), "chunks": [out], "flags": flags, **take, "chars": job.meter.chars, "summary": f"Paragraph {idx + 1} made again."}


def _fade_trim(samples: np.ndarray, seconds: float) -> np.ndarray:
    limit = int(seconds * audio.RATE)
    if len(samples) <= limit:
        return samples
    out = samples[:limit].copy()
    fade = int(0.4 * audio.RATE)
    out[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)
    return out


def preview(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """An 8-second sample of a voice, made once and kept (Assumed A4.8)."""
    text = str(data.get("text") or "").strip()
    if not text:
        raise JobError("bad_input", "no preview text")
    language = "ta" if data.get("language") == "ta" else "en-US"
    meter = Meter(data)
    provider = _provider(ctx, data)
    ctx.progress(20, "Making a preview")
    samples = _fade_trim(synth_text(provider, text, str(data.get("voice") or ""), VoiceSettings.from_input(data.get("settings")), language, meter), PREVIEW_SECONDS)
    ctx.usage = meter.usage()
    wav = audio.write_wav(ctx.scratch / "preview.wav", samples)
    mp3 = audio.write_mp3(wav, ctx.scratch / "preview.mp3", "128k")
    ctx.progress(80, "Saving the preview", force=True)
    path = ctx.upload(mp3, "voice_preview", "audio/mpeg")
    return {"voice_row_id": data.get("voice_row_id"), "preview_path": path, "duration": audio.duration(samples), "chars": meter.chars}



# A fixed sentence for the clone preview (the same for every clone, so they can be compared).
CLONE_TEST_SENTENCE = "This is my own voice, made in Khasim's Dhamaka Studio. Every word here was read from a script."


def clone_check(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Checks the owner's 20–60 second sample; if it is fine, keeps a clean copy and makes the preview.

    A sample that fails a check is not an error: the job finishes with `ok: false` and the measured problems,
    so the screen can say exactly what to fix.
    """
    urls = data.get("file_urls") or {}
    if not urls.get("sample"):
        raise JobError("bad_input", "no sample")
    ctx.progress(10, "Listening to your recording")
    raw = ctx.download(urls["sample"], "sample" + _ext_of(urls["sample"]))
    samples = audio.decode_file(raw)
    report = check_sample(samples)
    if not report.ok:
        return {"voice_row_id": data.get("voice_row_id"), "ok": False, "problems": report.problems, "measures": report.measures()}
    ctx.progress(35, "Saving a clean copy of your recording", force=True)
    clean = audio.write_wav(ctx.scratch / "sample-clean.wav", samples)
    sample_path = ctx.upload(clean, "voice_sample", "audio/wav")
    ctx.progress(50, "Making a preview in your voice", force=True)
    provider = get_provider("chatterbox", keys=ctx.key, sample_path=str(clean))
    meter = Meter({})
    voice_clip = _fade_trim(synth_text(provider, CLONE_TEST_SENTENCE, "clone", VoiceSettings(), "en-US", meter), PREVIEW_SECONDS)
    wav = audio.write_wav(ctx.scratch / "preview.wav", voice_clip)
    mp3 = audio.write_mp3(wav, ctx.scratch / "preview.mp3", "128k")
    preview_path = ctx.upload(mp3, "voice_preview", "audio/mpeg")
    return {
        "voice_row_id": data.get("voice_row_id"),
        "ok": True,
        "problems": [],
        "measures": report.measures(),
        "sample_path": sample_path,
        "preview_path": preview_path,
        "summary": "Your voice is ready.",
    }


def list_remote(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """The voices on the owner's ElevenLabs account (for Voices → Refresh list)."""
    provider_name = str(data.get("provider") or "elevenlabs")
    if provider_name != "elevenlabs":
        raise JobError("bad_input", "only ElevenLabs has a voice list to fetch")
    ctx.progress(30, "Fetching your ElevenLabs voices")
    voices = get_provider(provider_name, keys=ctx.key).list_voices()
    return {
        "provider": provider_name,
        "voices": [
            {"voice_id": v.voice_id, "name": v.name, "style": v.style, "accent": v.accent, "language": v.language, "category": v.category}
            for v in voices[:300]
        ],
        "summary": f"Found {len(voices)} voices.",
    }


# One word per service for Settings → Test (Sarvam costs well under ₹1).
TEST_WORDS = {"google_chirp": ("Hello.", "en-US-Chirp3-HD-Kore", "en-US"), "sarvam": ("வணக்கம்.", "anushka", "ta")}


def key_test(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Settings → Test for a voice key: ElevenLabs lists voices; Google and Sarvam make one word."""
    provider_name = str(data.get("provider") or "")
    ctx.progress(30, "Trying the key")
    if provider_name == "elevenlabs":
        voices = get_provider(provider_name, keys=ctx.key).list_voices()
        return {"provider": provider_name, "ok": True, "line": f"Key works. Your account has {len(voices)} voices."}
    if provider_name not in TEST_WORDS:
        raise JobError("bad_input", "no test for this service")
    text, voice, language = TEST_WORDS[provider_name]
    meter = Meter(data)
    samples = synth_text(get_provider(provider_name, keys=ctx.key), text, voice, VoiceSettings(), language, meter)
    ctx.usage = meter.usage()
    return {"provider": provider_name, "ok": True, "line": f"Key works. Made one word ({audio.duration(samples):.1f} seconds)."}
