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
from ..edit.ranges import keep_ranges, mark_fillers, retime_plan

# Steers the speech model to write down "um" and "uh" instead of dropping them (Phase 13 plan).
FILLER_PROMPT = "Umm, let me think, like, hmm... Okay, uh, here's what I, you know, mean."


def _ext_of(url: str, default: str = ".bin") -> str:
    tail = url.split("?", 1)[0].rsplit("/", 1)[-1]
    return "." + tail.rsplit(".", 1)[-1].lower()[:6] if "." in tail else default


def _minutes(seconds: float) -> int:
    return max(1, int(round(seconds / 60)))


def ingest(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    from ..render import audio as raudio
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

    words: list[dict[str, Any]] | None = None
    pauses: list[dict[str, Any]] | None = None
    model = None
    if data.get("keep_words"):
        # A built video (its words come from the voiceover's timings) or the same file uploaded again after the
        # 24-hour delete (the words and cuts are kept): only the preview copy, the poster and the peaks are made.
        peaks_path = write_peaks(ctx, samples, "edit-peaks", "edit_peaks")
        del samples
    else:
        words, pauses, model, peaks_path = _hear(ctx, samples, language, duration, total_min)
    return _finish_ingest(ctx, data, src, info, fp, duration, words, pauses, model, peaks_path, language)


def _hear(ctx: Any, samples: np.ndarray, language: str, duration: float, total_min: int) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str, str]:
    from ..align.transcribe import transcribe
    from ..voice import audio as vaudio
    from .peaks import write_peaks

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
    return words, pauses, model, peaks_path


def _finish_ingest(ctx: Any, data: dict[str, Any], src: Any, info: dict[str, Any], fp: str, duration: float, words: Any, pauses: Any, model: Any, peaks_path: str, language: str) -> dict[str, Any]:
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
        "keep_words": words is None,
        "summary": (f"{len(words)} words heard" if words is not None else "Preview copy made") + f" in {int(duration // 60)}:{int(duration % 60):02d}.",
    }


# ---------------------------------------------------------------- export


def loudness_ok(lufs: float | None, true_peak_db: float | None) -> bool:
    """Rule 16 with the Phase 9 master check's tolerance: −14 LUFS ±1 and a measured true peak ≤ −1.4 dB (−1.5 dBTP
    target). Used by Edit-by-text exports and Shorts."""
    from ..render.qc import LUFS_RANGE, PEAK_MAX

    return lufs is not None and true_peak_db is not None and LUFS_RANGE[0] <= lufs <= LUFS_RANGE[1] and true_peak_db <= PEAK_MAX

CHUNK = 100  # ranges per filter graph (Phase 13 plan)
XFADE = 0.010  # 10 ms audio crossfade at every join
MAX_W, MAX_H, MAX_FPS = 1920, 1080, 60.0
SYNC_LIMIT = 0.05  # rule 16: picture and sound within 50 ms


def quiet_snap(samples: np.ndarray, rate: int):
    """Moves a cut point to the quietest 5 ms inside [lo, hi] (closest to t on a tie)."""
    step = max(1, int(rate * 0.005))

    def snap(t: float, lo: float, hi: float) -> float:
        a, b = int(lo * rate), int(hi * rate)
        if b - a < step * 2:
            return t
        seg = samples[a:b]
        n = len(seg) // step
        if n < 1:
            return t
        rms = np.sqrt(np.mean(np.square(seg[: n * step].reshape(n, step), dtype=np.float64), axis=1))
        centres = (a + (np.arange(n) + 0.5) * step) / rate
        low = float(rms.min())
        cand = centres[rms <= low + 1e-6]
        return float(cand[np.argmin(np.abs(cand - t))])

    return snap


def join_with_crossfades(parts: list[dict[str, np.ndarray]], rate: int, seconds: float = XFADE) -> np.ndarray:
    """Joins parts {core, pre, post} with a crossfade centred on each join that keeps the total length exactly the sum
    of the cores (so picture and sound never drift apart): the end of one part fades out into the sound that followed
    it in the source while the next fades in from the sound that came before it."""
    h = max(1, int(round(seconds * rate / 2)))
    out = np.concatenate([p["core"] for p in parts]).astype(np.float32) if parts else np.zeros(0, dtype=np.float32)
    pos = 0
    ramp = np.linspace(0.0, 1.0, 2 * h, dtype=np.float32)
    for k in range(len(parts) - 1):
        a, b = parts[k], parts[k + 1]
        pos += len(a["core"])
        if len(a["core"]) < 2 * h or len(b["core"]) < 2 * h:
            continue
        out_tail = np.concatenate([a["core"][-h:], a["post"][:h]])
        in_head = np.concatenate([b["pre"][-h:], b["core"][:h]])
        out_tail = np.pad(out_tail, (0, 2 * h - len(out_tail)))
        in_head = np.pad(in_head, (2 * h - len(in_head), 0))
        out[pos - h : pos + h] = out_tail * (1.0 - ramp) + in_head * ramp
    return out


def _fit(x: np.ndarray, n: int) -> np.ndarray:
    return x[:n] if len(x) >= n else np.concatenate([x, np.zeros(n - len(x), dtype=np.float32)])


def plan_pieces(segments: list[dict[str, Any]], fps: float) -> list[dict[str, Any]]:
    """Each segment on the frame grid: source frames [i0, i1) and the frames it fills in the film (n).

    The sound is never rounded: it is cut exactly at the snapped points, which always sit inside a pause (rule 17), so a
    gap between two words shorter than a frame is not clipped. The picture follows it on the frame grid: each piece's
    frame count comes from rounding the running total (not each piece on its own), so picture and sound stay within half
    a frame at every join and the film's length equals the sum of the pieces within one frame.
    """
    out: list[dict[str, Any]] = []
    o = 0.0
    for g in segments:
        if g["kind"] == "src":
            length = float(g["e"]) - float(g["s"])
        else:
            length = float(g["d"])
        if length <= 0:
            continue
        f0, f1 = int(round(o * fps)), int(round((o + length) * fps))
        o += length
        n = f1 - f0
        if n < 1:
            # Shorter than a frame: its sound is still kept (exact), the picture gets no frame of its own.
            out.append({**g, "i0": int(round(float(g["s"]) * fps)), "i1": int(round(float(g["s"]) * fps)), "n": 0, "mode": "none", "a_s": float(g["s"]), "a_len": length})
            continue
        i0 = int(round(float(g["s"]) * fps))
        if g["kind"] == "src":
            out.append({**g, "i0": i0, "i1": i0 + n, "n": n, "mode": "copy", "a_s": float(g["s"]), "a_len": length})
        else:
            i1 = max(int(round(float(g["e"]) * fps)), i0 + 1)
            out.append({**g, "i0": i0, "i1": i1, "n": n, "mode": retime_plan((i1 - i0) / fps, n / fps)["mode"], "a_s": float(g["s"]), "a_len": length})
    return out


def audio_span(p: dict[str, Any], rate: int) -> tuple[int, int]:
    """(first sample, sample count) of a piece's sound — the exact snapped cut, never moved to the frame grid."""
    return int(round(p["a_s"] * rate)), int(round(p["a_len"] * rate))


def _piece_filter(p: dict[str, Any], fps: float, label_in: str, label_out: str) -> str:
    i0, i1, n = p["i0"], p["i1"], p["n"]
    if p["mode"] == "copy":
        # The last piece can ask for one frame past the source's end (running-total rounding): the last frame is held.
        return f"[{label_in}]trim=start_frame={i0}:end_frame={i1},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop={n},trim=end_frame={n},setpts=PTS-STARTPTS[{label_out}]"
    if p["mode"] == "trim":
        return f"[{label_in}]trim=start_frame={i0}:end_frame={i0 + n},setpts=PTS-STARTPTS[{label_out}]"
    stretch = f",setpts=PTS*{n / (i1 - i0):.6f},fps={fps:.6f}" if p["mode"] == "stretch" else ""
    return (f"[{label_in}]trim=start_frame={i0}:end_frame={i1},setpts=PTS-STARTPTS{stretch},"
            f"tpad=stop_mode=clone:stop={n},trim=end_frame={n},setpts=PTS-STARTPTS[{label_out}]")


def cut_picture(src: Path, pieces: list[dict[str, Any]], fps: float, size: tuple[int, int], work: Path, progress: Any = None) -> Path:
    """Frame-accurate cut of the original picture, re-encoded (libx264 crf 20) in chunks of 100 ranges, then joined."""
    from ..render.encode import concat

    w, h = size
    pieces = [p for p in pieces if p["n"] > 0]
    chunks = [pieces[k : k + CHUNK] for k in range(0, len(pieces), CHUNK)]
    files: list[Path] = []
    for c, chunk in enumerate(chunks):
        last = max(p["i1"] for p in chunk)
        labels = [f"v{k}" for k in range(len(chunk))]
        graph = [f"[0:v]setpts=PTS-STARTPTS,fps={fps:.6f},split={len(chunk)}" + "".join(f"[{x}]" for x in labels)] if len(chunk) > 1 else [f"[0:v]setpts=PTS-STARTPTS,fps={fps:.6f}[v0]"]
        for k, p in enumerate(chunk):
            graph.append(_piece_filter(p, fps, labels[k], f"o{k}"))
        graph.append("".join(f"[o{k}]" for k in range(len(chunk))) + f"concat=n={len(chunk)}:v=1:a=0,scale={w}:{h},setsar=1,format=yuv420p[v]")
        script = work / f"chunk{c:03d}.txt"
        script.write_text(";\n".join(graph), encoding="utf-8")
        out = work / f"chunk{c:03d}.mp4"
        r = media._run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-to", f"{(last + 2) / fps:.4f}", "-i", str(src),
            "-filter_complex_script", str(script), "-map", "[v]", "-an",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", f"{fps:.6f}", str(out),
        ])
        if r.returncode != 0 or not out.exists():
            raise JobError("render_failed", "could not cut the picture")
        files.append(out)
        if progress:
            progress(c + 1, len(chunks))
    return files[0] if len(files) == 1 else concat(files, work / "picture.mp4")


def out_size(width: int, height: int) -> tuple[int, int]:
    """Source size, scaled down to fit 1920×1080 when bigger (A13.5), even numbers for H.264."""
    if width <= 0 or height <= 0:
        return 1280, 720
    k = min(1.0, MAX_W / width, MAX_H / height)
    return max(2, int(width * k) // 2 * 2), max(2, int(height * k) // 2 * 2)


def mapped_words(words: list[dict[str, Any]], segments: list[dict[str, Any]], revoice_words: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Caption words on the edited film's clock: kept words moved by their segment, re-voiced lines' own words."""
    out: list[dict[str, Any]] = []
    for g in segments:
        if g["kind"] == "src":
            for w in words:
                s, e = float(w["s"]), float(w["e"])
                if s >= g["s"] - 0.001 and e <= g["e"] + 0.001:
                    out.append({**w, "s": round(g["o"] + s - g["s"], 3), "e": round(g["o"] + e - g["s"], 3)})
        else:
            for w in revoice_words.get(g["id"], []):
                out.append({"w": w["w"], "s": round(g["o"] + float(w["s"]), 3), "e": round(g["o"] + min(float(w["e"]), g["d"]), 3), "new_cue": w is revoice_words[g["id"]][0]})
    out.sort(key=lambda w: w["s"])
    return out


def mapped_pauses(pauses: list[dict[str, Any]], segments: list[dict[str, Any]]) -> list[list[float]]:
    """The recording's silent parts on the edited film's clock (Phase 14 cuts Shorts on them). Parts that meet at a
    join are merged into one pause."""
    out: list[list[float]] = []
    for g in segments:
        if g["kind"] != "src":
            continue
        for p in pauses:
            a, b = max(float(p["s"]), g["s"]), min(float(p["e"]), g["e"])
            if b - a >= 0.02:
                out.append([round(g["o"] + a - g["s"], 3), round(g["o"] + b - g["s"], 3)])
    out.sort()
    merged: list[list[float]] = []
    for a, b in out:
        if merged and a - merged[-1][1] <= 0.02:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    return [[a, b] for a, b in merged if b - a >= 0.1]


def export(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    from ..align.measure import loudness
    from ..align.srt import make_cues, to_srt
    from ..render import audio as raudio
    from ..render import encode
    from ..render.captions import CaptionStyle, burn

    urls = data.get("file_urls") or {}
    if not urls.get("source"):
        raise JobError("input_missing", "no recording")
    words = [w for w in (data.get("words") or []) if isinstance(w, dict) and "s" in w and "e" in w]
    pauses = [p for p in (data.get("pauses") or []) if isinstance(p, dict)]
    state = data.get("state") if isinstance(data.get("state"), dict) else {}
    ctx.progress(2, "Getting the recording", force=True)
    src = Path(ctx.download(str(urls["source"]), "source" + _ext_of(str(urls["source"]))))
    info = media.probe(src)
    R = raudio.RATE
    samples = raudio.load(src)
    duration = float(data.get("duration") or info["duration"] or len(samples) / R)

    revoice_audio: dict[str, np.ndarray] = {}
    revoice_words: dict[str, list[dict[str, Any]]] = {}
    for rv in state.get("revoices") or []:
        rid = str(rv.get("id") or "")
        url = urls.get(f"rv_{rid}")
        if not url:
            raise JobError("input_missing", "a re-voiced line is gone")
        revoice_audio[rid] = raudio.load(Path(ctx.download(str(url), f"rv_{rid}" + _ext_of(str(url), ".wav"))))
        revoice_words[rid] = [w for w in (rv.get("words") or []) if isinstance(w, dict)]

    k = keep_ranges(words, pauses, duration, state, snap=quiet_snap(samples, R))
    if not k["segments"]:
        raise JobError("bad_input", "everything was cut")
    fps = min(MAX_FPS, float(info["fps"] or 30.0)) if info["has_video"] else 30.0
    pieces = plan_pieces(k["segments"], fps)
    if not any(p["n"] for p in pieces):
        raise JobError("bad_input", "everything was cut")
    frames = sum(p["n"] for p in pieces)
    total = frames / fps
    n_samples = int(round(total * R))

    ctx.progress(8, "Cutting and joining — 8%", force=True)
    h = max(1, int(round(XFADE * R / 2)))
    parts: list[dict[str, np.ndarray]] = []
    for p in pieces:
        a, n = audio_span(p, R)
        if p["kind"] == "src":
            core = _fit(samples[a : a + n], n)
            pre = samples[max(0, a - h) : a]
            post = samples[a + n : a + n + h]
        else:
            core = _fit(revoice_audio[p["id"]], n)
            pre = post = np.zeros(h, dtype=np.float32)
        parts.append({"core": core, "pre": pre, "post": post})
    sound = _fit(join_with_crossfades(parts, R), n_samples)
    del samples

    burn_on = bool((data.get("captions") or {}).get("burn")) and bool(info["has_video"])
    out_words = mapped_words(words, k["segments"], revoice_words)
    size = out_size(int(info["width"]), int(info["height"]))
    if info["has_video"]:

        def chunk_done(done: int, of: int) -> None:
            pct = 10 + int(55 * done / max(1, of))
            ctx.progress(pct, f"Cutting and joining — {pct}%")

        picture = cut_picture(src, pieces, fps, size, ctx.scratch, chunk_done)
    else:
        # A sound-only recording becomes a plain paper-coloured video of the same length (rule 17 paper).
        picture = ctx.scratch / "picture.mp4"
        r = media._run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"color=c=0xFAF9F6:s=1280x720:r=30:d={total:.4f}",
                        "-frames:v", str(frames), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", str(picture)])
        if r.returncode != 0:
            raise JobError("render_failed", "could not make the picture")
    if burn_on and out_words:
        ctx.progress(68, "Drawing the captions", force=True)
        cap = data.get("captions") or {}
        style = CaptionStyle.from_config(cap.get("style") or {}, cap.get("options") or {})
        picture = burn(picture, out_words, style, ctx.scratch / "picture_captions.mp4", fps, total, ctx.scratch / "captions")

    ctx.progress(76, "Evening out the loudness", force=True)
    mix = raudio.write_float_wav(ctx.scratch / "edit_mix.wav", sound)
    mastered = raudio.master(mix, ctx.scratch / "edit_master.wav", n_samples)
    out = encode.mux(picture, mastered, ctx.scratch / "edited.mp4")
    ctx.progress(88, "Checking the video", force=True)
    v, a = encode.durations(out)
    if v is None or a is None or abs(v - a) > SYNC_LIMIT:
        raise JobError("duration_mismatch", f"picture {v} vs sound {a}")
    level = loudness(out)
    checks = [
        {"key": "av_sync", "ok": True, "line": f"Picture {v:.2f} s, sound {a:.2f} s — within 0.05 s"},
        {"key": "loudness", "ok": loudness_ok(level.lufs, level.true_peak_db),
         "line": f"{level.lufs} LUFS, peak {level.true_peak_db} dB"},
    ]
    ctx.progress(93, "Saving the video", force=True)
    video_path = ctx.upload(out, "edit_video", "video/mp4")
    srt_path = None
    if data.get("srt", True) and out_words:
        srt = ctx.scratch / "edited.srt"
        srt.write_text(to_srt(make_cues(out_words, duration=total)), encoding="utf-8")
        srt_path = ctx.upload(srt, "edit_srt", "application/x-subrip")
    return {
        "edit_id": data.get("edit_id"),
        "export_id": data.get("export_id"),
        "video_path": video_path,
        "srt_path": srt_path,
        "duration_video": v,
        "duration_audio": a,
        "frames": frames,
        "fps": fps,
        "total": round(total, 3),
        "cuts": k["cuts"],
        "lufs": level.lufs,
        "true_peak_db": level.true_peak_db,
        "auto_checks": checks,
        "joins": [round(sum(audio_span(p, R)[1] for p in pieces[: j + 1]) / R, 3) for j in range(len(pieces) - 1)],
        # Phase 14: the edited film's words and pauses, so the export can be cut into Shorts on its own pauses.
        "words": [{"w": w["w"], "s": w["s"], "e": w["e"]} for w in out_words][:60000],
        "pauses": mapped_pauses(pauses, k["segments"]),
        "summary": f"Exported {int(total // 60)}:{int(total % 60):02d} with {k['cuts']} cuts.",
    }


# ---------------------------------------------------------------- re-voice one sentence

AROUND = 5.0  # seconds of the recording either side the new line is matched to
MAX_GAIN_DB = 24.0


def load_window(src: Path, start: float, seconds: float) -> np.ndarray:
    """Only part of the recording's sound (a long recording is never decoded whole for one sentence)."""
    from ..render import audio as raudio

    if seconds <= 0:
        return np.zeros(0, dtype=np.float32)
    r = raudio._ff(["-loglevel", "error", "-ss", f"{max(0.0, start):.3f}", "-t", f"{seconds:.3f}", "-i", str(src), "-vn", "-ac", "1", "-ar", str(raudio.RATE), "-f", "f32le", "pipe:1"])
    if r.returncode != 0:
        raise JobError("audio_unreadable", "could not read the recording's sound")
    return np.frombuffer(r.stdout, dtype="<f4").astype(np.float32).copy()


def match_level(line: np.ndarray, around: np.ndarray) -> tuple[np.ndarray, float]:
    """Gain so the new line's speech level equals the surrounding speech (rule: within ±1 dB). Returns the line and the
    remaining difference in dB (a peak that would clip is the only thing that leaves a difference)."""
    from ..render.audio import speech_rms

    want, have = speech_rms(around), speech_rms(line)
    if want <= 1e-6 or have <= 1e-6:
        return line, 0.0
    gain_db = max(-MAX_GAIN_DB, min(MAX_GAIN_DB, 20 * float(np.log10(want / have))))
    out = (line * (10 ** (gain_db / 20))).astype(np.float32)
    peak = float(np.max(np.abs(out))) if len(out) else 0.0
    if peak > 0.99:
        out = (out * (0.99 / peak)).astype(np.float32)
    got = speech_rms(out)
    return out, round(20 * float(np.log10(got / want)), 2) if got > 0 else 0.0


def line_words(text: str, heard: list[dict[str, Any]], seconds: float) -> list[dict[str, Any]]:
    """Caption words for the new line: the typed words, on the heard timings when the counts agree, else spread evenly."""
    typed = text.split()
    if not typed:
        return []
    if len(heard) == len(typed):
        return [{"w": w, "s": round(float(h["s"]), 3), "e": round(min(seconds, float(h["e"])), 3)} for w, h in zip(typed, heard)]
    step = seconds / len(typed)
    return [{"w": w, "s": round(k * step, 3), "e": round((k + 0.85) * step, 3)} for k, w in enumerate(typed)]


def revoice(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """One sentence made again with a voice (Phase 4 provider interface and speech check, one automatic redo), trimmed,
    matched to the loudness of the 5 seconds of speech around it, and returned with its words."""
    from ..align.transcribe import transcribe
    from ..voice import audio as vaudio
    from ..voice.base import VoiceSettings
    from ..voice.verify import compare, get_transcriber
    from .align import _trim_silence
    from .voice import FATAL_PROVIDER_CODES, Meter, _provider, synth_text

    text = str(data.get("text") or "").strip()
    if not text:
        raise JobError("bad_input", "no text for the line")
    urls = data.get("file_urls") or {}
    if not urls.get("source"):
        raise JobError("input_missing", "no recording")
    language = "ta" if data.get("language") == "ta" else "en-US"
    meter = Meter(data)
    provider = _provider(ctx, data)
    hear = get_transcriber(str(data.get("provider") or ""))
    voice = str(data.get("voice") or "")
    settings = VoiceSettings.from_input(data.get("settings"))
    line: np.ndarray | None = None
    check = None
    for attempt in (1, 2):
        ctx.progress(10 + 30 * (attempt - 1), "Making the new line" if attempt == 1 else "Making the new line again", force=True)
        try:
            made = synth_text(provider, text, voice, settings, language, meter)
        except JobError as exc:
            if exc.code in FATAL_PROVIDER_CODES or attempt == 2:
                raise
            continue
        ctx.progress(35 + 30 * (attempt - 1), "Checking the new line", force=True)
        check = compare(text, hear(made, language), language)
        line = made
        if check.ok or not meter.can_spend(len(text)):
            break
    ctx.usage = meter.usage()
    if line is None:
        raise JobError("provider_5xx", "the voice service did not answer")
    line = _trim_silence(line)
    if len(line) == 0:
        raise JobError("no_speech", "the new line is silent")

    ctx.progress(75, "Matching the loudness", force=True)
    src = Path(ctx.download(str(urls["source"]), "source" + _ext_of(str(urls["source"]))))
    a, b = float(data.get("s") or 0), float(data.get("e") or 0)
    before = load_window(src, max(0.0, a - AROUND), min(AROUND, a))
    after = load_window(src, b, AROUND)
    line, diff_db = match_level(line, np.concatenate([before, after]))
    seconds = round(vaudio.duration(line), 3)
    heard, _model = transcribe(line, language)
    wav = vaudio.write_wav(ctx.scratch / "revoice.wav", line)
    ctx.progress(92, "Saving the new line", force=True)
    path = ctx.upload(wav, "revoice_audio", "audio/wav")
    return {
        "edit_id": data.get("edit_id"),
        "revoice_id": data.get("revoice_id"),
        "audio_path": path,
        "duration": seconds,
        "words": line_words(text, heard, seconds),
        "level_diff_db": diff_db,
        "heard": check.heard[:1000] if check else "",
        "match_percent": check.match_percent if check else None,
        "check_ok": bool(check and check.ok),
        "cost_inr": meter.cost_inr(),
        "summary": f"New line made — {seconds:.1f} s.",
    }
