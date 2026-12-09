"""The one audio pass over a finished film (Phase 9).

voice (48 kHz)
+ sound effects at scene time + `at` (our own synthesised sounds in worker/assets/sfx), set Quiet / Normal / Loud =
  −24 / −20 / −16 dB under the voice (RMS of the speech)
+ optional music (off by default): looped with 1 s crossfades if shorter (or it simply ends), trimmed if longer,
  ducked a further 4 dB while speech is present, faded in/out, and set so its integrated loudness sits the chosen
  18–22 dB under the voice's (measured with ebur128 on the stems, after ducking)
→ cut/padded to exactly the picture length (frames ÷ 30) → 0.6 s fade-out at the very end
→ two-pass loudnorm I=-14 : TP=-1.5 : LRA=11 over the whole mix (rule 16) → 48 kHz WAV, muxed as AAC 192 kbps.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import numpy as np

from ..align.measure import loudness
from ..common.errors import JobError
from ..voice import audio as va
from . import sfx_synth
from .canvas import assets_dir

RATE = va.RATE
TARGET_I = -14.0
TARGET_TP = -1.5
TARGET_LRA = 11.0
END_FADE = 0.6
PEAK_SAFE = -1.7
SFX_LEVELS = (-24, -20, -16)
MUSIC_UNDER = (-22, -18)
DUCK_DB = 4.0
CROSSFADE = 1.0
SPEECH_BELOW_PEAK_DB = 30.0


def _ff(args: list[str], timeout: int = 1500) -> subprocess.CompletedProcess[bytes]:
    try:
        return subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *args], capture_output=True, timeout=timeout, check=False)
    except FileNotFoundError as exc:  # pragma: no cover
        raise JobError("job_error", "ffmpeg missing") from exc


def load(path: Path) -> np.ndarray:
    """Any audio file (WAV, MP3, M4A...) → mono float32 at 48 kHz. Read from the path so M4A works too."""
    r = _ff(["-loglevel", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "pipe:1"])
    if r.returncode != 0:
        raise JobError("audio_unreadable", "could not read the audio")
    return np.frombuffer(r.stdout, dtype="<f4").astype(np.float32).copy()


def fit_length(x: np.ndarray, n: int) -> np.ndarray:
    """Exactly n samples: trimmed, or padded with silence (never stretched)."""
    if len(x) >= n:
        return x[:n]
    return np.concatenate([x, np.zeros(n - len(x), dtype=np.float32)])


def end_fade(x: np.ndarray, seconds: float = END_FADE) -> np.ndarray:
    n = min(len(x), int(round(seconds * RATE)))
    if n <= 0:
        return x
    y = x.copy()
    y[-n:] *= np.linspace(1.0, 0.0, n, dtype=np.float32)
    return y


def write_float_wav(path: Path, x: np.ndarray) -> Path:
    """32-bit float WAV so the mix never clips before mastering."""
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-c:a", "pcm_f32le", str(path)],
        input=np.ascontiguousarray(x, dtype=np.float32).tobytes(),
        capture_output=True,
        check=False,
    )
    if r.returncode != 0:
        raise JobError("render_failed", "could not write the mix")
    return path


def _loudnorm_json(err: str) -> dict[str, str]:
    m = re.findall(r"\{[^{}]*\"input_i\"[^{}]*\}", err, re.S)
    if not m:
        raise JobError("render_failed", "loudness could not be measured")
    return json.loads(m[-1])


def master(mix_wav: Path, out_wav: Path, samples: int) -> Path:
    """Two-pass loudnorm to −14 LUFS / −1.5 dBTP, then exactly `samples` long at 48 kHz."""
    base = f"loudnorm=I={TARGET_I}:TP={TARGET_TP}:LRA={TARGET_LRA}"
    r1 = _ff(["-i", str(mix_wav), "-af", base + ":print_format=json", "-f", "null", "-"])
    if r1.returncode != 0:
        raise JobError("render_failed", "loudness could not be measured")
    m = _loudnorm_json(r1.stderr.decode("utf-8", "replace"))
    if m.get("input_i") in ("-inf", None):
        # Silent film: nothing to normalise.
        write_float_wav(out_wav, np.zeros(samples, dtype=np.float32))
        return out_wav
    second = (
        f"{base}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
        f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true:print_format=summary"
    )
    tmp = out_wav.with_name(out_wav.stem + ".norm.wav")
    r2 = _ff(["-y", "-i", str(mix_wav), "-af", second + f",aresample={RATE}", "-ar", str(RATE), "-ac", "1", "-c:a", "pcm_f32le", str(tmp)])
    if r2.returncode != 0:
        raise JobError("render_failed", "loudness pass failed")
    y = fit_length(load(tmp), samples)
    tmp.unlink(missing_ok=True)
    write_float_wav(out_wav, y)
    # loudnorm in linear mode can leave the true peak a little high on peaky mixes (a quiet voice plus effects).
    # Then: gain to the target loudness, a 4x-oversampled limiter a margin under −1.5 dBTP, measure, repeat.
    for _ in range(3):
        loud = loudness(out_wav)
        if loud.true_peak_db is None or loud.lufs is None:
            break
        if loud.true_peak_db <= PEAK_SAFE and abs(loud.lufs - TARGET_I) <= 0.5:
            break
        _limit(out_wav, TARGET_I - loud.lufs, samples)
    return out_wav


def _limit(wav: Path, gain_db: float, samples: int) -> None:
    lim = 10 ** ((PEAK_SAFE - 0.3) / 20)
    tmp = wav.with_name(wav.stem + ".lim.wav")
    af = (f"volume={gain_db:.3f}dB,aresample={RATE * 4},"
          f"alimiter=limit={lim:.5f}:level=disabled:latency=enabled:attack=2:release=40:asc=1,aresample={RATE}")
    r = _ff(["-y", "-i", str(wav), "-af", af, "-ar", str(RATE), "-ac", "1", "-c:a", "pcm_f32le", str(tmp)])
    if r.returncode != 0:
        raise JobError("render_failed", "peak limiter failed")
    write_float_wav(wav, fit_length(load(tmp), samples))
    tmp.unlink(missing_ok=True)


def _sfx_sound(name: str) -> np.ndarray:
    p = assets_dir() / "sfx" / f"{name}.wav"
    if p.exists():
        return load(p)
    return sfx_synth.make(name) if name in sfx_synth.SOUNDS else np.zeros(1, dtype=np.float32)


def sfx_events(scenes: list[dict], spans: list) -> list[tuple[str, float]]:
    """(name, seconds) for every sound effect of the scenes in `spans`; an effect past its scene's end is dropped."""
    out: list[tuple[str, float]] = []
    for sp in spans:
        spec = scenes[sp.index].get("spec") if isinstance(scenes[sp.index].get("spec"), dict) else {}
        for fx in spec.get("sfx") or []:
            if not isinstance(fx, dict) or fx.get("name") not in sfx_synth.SOUNDS:
                continue
            at = float(fx.get("at") or 0)
            if 0 <= at < sp.frames / 30:
                out.append((str(fx["name"]), sp.f0 / 30 + at))
    return out


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) if len(x) else 0.0


def speech_mask(voice: np.ndarray, frame: float = 0.05) -> np.ndarray:
    """1.0 where the voice is speaking (per sample), from 50 ms frame levels within 30 dB of the loudest frame."""
    db = va.frame_db(voice, frame)
    if not len(db):
        return np.zeros(len(voice), dtype=np.float32)
    on = (db > (float(np.max(db)) - SPEECH_BELOW_PEAK_DB)).astype(np.float32)
    k = max(1, int(0.2 / frame))  # hold 0.2 s either side so short gaps between words stay ducked
    on = np.convolve(on, np.ones(2 * k + 1), mode="same") > 0
    per = np.repeat(on.astype(np.float32), int(round(frame * RATE)))
    return fit_length(per, len(voice))


def speech_rms(voice: np.ndarray) -> float:
    m = speech_mask(voice) > 0.5
    return _rms(voice[m]) if m.any() else _rms(voice)


def place_sfx(n: int, events: list[tuple[str, float]], voice: np.ndarray, level_db: float) -> np.ndarray:
    track = np.zeros(n, dtype=np.float32)
    if not events:
        return track
    ref = speech_rms(voice) or 0.05
    cache: dict[str, np.ndarray] = {}
    for name, t in events:
        if name not in cache:
            x = _sfx_sound(name)
            body = x[np.abs(x) > 0.01 * (np.abs(x).max() or 1)]
            cache[name] = x * (ref * 10 ** (level_db / 20) / (_rms(body) or 1.0))
        x = cache[name]
        i = int(round(t * RATE))
        if i >= n:
            continue
        j = min(n, i + len(x))
        track[i:j] += x[: j - i]
    return track


def loop_to(x: np.ndarray, n: int, loop: bool, crossfade: float = CROSSFADE) -> np.ndarray:
    """Music to length n: trimmed if longer; looped with crossfades if shorter (or ends and stays silent)."""
    if len(x) >= n or not loop or len(x) < int(crossfade * RATE) * 3:
        return fit_length(x, n)
    cf = int(crossfade * RATE)
    out = x.copy()
    fade_in = np.linspace(0.0, 1.0, cf, dtype=np.float32)
    while len(out) < n:
        tail = out[-cf:] * (1 - fade_in) + x[:cf] * fade_in
        out = np.concatenate([out[:-cf], tail, x[cf:]])
    return out[:n]


def duck_curve(mask: np.ndarray, duck_db: float = DUCK_DB, attack: float = 0.1, release: float = 0.4) -> np.ndarray:
    """Gain (linear) that dips `duck_db` while speech is present, with smooth attack/release."""
    target = np.where(mask > 0.5, 10 ** (-duck_db / 20), 1.0).astype(np.float32)
    step = 100  # work in 100-sample blocks for speed
    blocks = target[::step]
    out = np.empty_like(blocks)
    g = 1.0
    ka, kr = 1 - np.exp(-step / (attack * RATE)), 1 - np.exp(-step / (release * RATE))
    for i, t in enumerate(blocks):
        g += (ka if t < g else kr) * (t - g)
        out[i] = g
    return fit_length(np.repeat(out, step), len(mask))


def fades(n: int, fade_in: float, fade_out: float) -> np.ndarray:
    g = np.ones(n, dtype=np.float32)
    a = min(n, int(round(max(0.0, fade_in) * RATE)))
    b = min(n, int(round(max(0.0, fade_out) * RATE)))
    if a:
        g[:a] = np.linspace(0.0, 1.0, a, dtype=np.float32)
    if b:
        g[n - b :] *= np.linspace(1.0, 0.0, b, dtype=np.float32)
    return g


def lufs_of(x: np.ndarray, work: Path, name: str) -> float | None:
    if not len(x) or not np.any(x):
        return None
    p = write_float_wav(work / f"{name}.wav", x)
    return loudness(p).lufs


def music_stem(music: np.ndarray, voice: np.ndarray, n: int, opts: dict, work: Path) -> np.ndarray:
    under = float(opts.get("under_db", -20))
    under = min(MUSIC_UNDER[1], max(MUSIC_UNDER[0], under))
    x = loop_to(music, n, bool(opts.get("loop", True)))
    x = x * duck_curve(speech_mask(fit_length(voice, n)))
    x = x * fades(n, float(opts.get("fade_in", 2)), float(opts.get("fade_out", 3)))
    v_lufs = lufs_of(fit_length(voice, n), work, "voice_ref")
    m_lufs = lufs_of(x, work, "music_ref")
    if v_lufs is None or m_lufs is None:
        return np.zeros(n, dtype=np.float32)
    return (x * 10 ** ((v_lufs + under - m_lufs) / 20)).astype(np.float32)


def mix(voice_path: Path, seconds: float, work: Path, sfx: list[tuple[str, float]] | None = None, sfx_level_db: float = -20, music: Path | None = None, music_opts: dict | None = None) -> dict[str, np.ndarray]:
    """The stems and their sum, exactly `seconds` long (before mastering)."""
    n = int(round(seconds * RATE))
    voice = fit_length(load(voice_path), n)
    level = min(SFX_LEVELS, key=lambda v: abs(v - float(sfx_level_db)))
    fx = place_sfx(n, sfx or [], voice, level)
    mus = music_stem(load(music), voice, n, music_opts or {}, work) if music is not None else np.zeros(n, dtype=np.float32)
    return {"voice": voice, "sfx": fx, "music": mus, "mix": end_fade(voice + fx + mus)}


def build(voice_path: Path, seconds: float, work: Path, sfx: list[tuple[str, float]] | None = None, sfx_level_db: float = -20, music: Path | None = None, music_opts: dict | None = None) -> Path:
    """Finished sound for `seconds` of picture: voice + effects + music, end fade, mastered to −14 LUFS."""
    stems = mix(voice_path, seconds, work, sfx, sfx_level_db, music, music_opts)
    n = len(stems["mix"])
    path = write_float_wav(work / "mix.wav", stems["mix"])
    return master(path, work / "master.wav", n)
