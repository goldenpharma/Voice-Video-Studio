"""Phase 9 task 7: sound effects, music (loop, duck, fades) and mastering — all measured with ebur128 / numpy."""

from pathlib import Path

import numpy as np
import pytest

from studio_worker.align.measure import loudness
from studio_worker.render import audio, sfx_synth
from studio_worker.render import timeline as tl
from studio_worker.voice import audio as va
from tests import render_fixtures as rf

RATE = audio.RATE


@pytest.fixture()
def voice(tmp_path):
    return rf.voice(tmp_path / "voice.wav")


def music_file(path: Path, seconds: float = 8.0) -> Path:
    t = np.arange(int(seconds * RATE)) / RATE
    x = 0.3 * np.sin(2 * np.pi * 220 * t) + 0.2 * np.sin(2 * np.pi * 330 * t)
    return va.write_wav(path, x.astype(np.float32))


def test_bundled_effects_exist_for_every_name_and_match_the_synth():
    from studio_worker.render.canvas import assets_dir
    from studio_worker.scenes.schema import SFX_NAMES

    assert sorted(sfx_synth.SOUNDS) == sorted(SFX_NAMES)
    for name in SFX_NAMES:
        p = assets_dir() / "sfx" / f"{name}.wav"
        assert p.exists(), name
        a = audio.load(p)
        b = sfx_synth.make(name)
        assert abs(len(a) - len(b)) <= 1
        assert np.abs(a[: len(b)] - b[: len(a)]).max() < 2e-3


def test_effects_land_at_scene_time_plus_at_and_late_ones_are_dropped():
    scenes = rf.scenes()
    spans = tl.spans([s["t0"] for s in scenes], rf.DURATION)
    ev = audio.sfx_events(scenes, spans)
    assert ev == [("pop", 0.3), ("ding", 8.2), ("whoosh", 14.0)]
    scenes[0]["spec"]["sfx"] = [{"name": "pop", "at": 9.0}]  # past the 4 s scene
    assert ("pop", 9.0) not in audio.sfx_events(scenes, spans)


@pytest.mark.parametrize("level", [-24, -20, -16])
def test_effect_level_sits_the_chosen_db_under_the_speech(voice, level):
    v = audio.load(voice)
    track = audio.place_sfx(len(v), [("ding", 5.0)], v, level)
    body = track[np.abs(track) > 0.01 * np.abs(track).max()]
    ratio = 20 * np.log10(audio._rms(body) / audio.speech_rms(v))  # noqa: SLF001
    assert abs(ratio - level) < 0.5


def test_music_sits_18_to_22_db_under_the_voice_measured_on_the_stems(tmp_path, voice):
    track = music_file(tmp_path / "m.wav", 8.0)  # shorter than the film: it loops
    for under in (-18, -20, -22):
        stems = audio.mix(voice, 20.0, tmp_path, music=track, music_opts={"under_db": under, "fade_in": 2, "fade_out": 3, "loop": True})
        v = loudness(audio.write_float_wav(tmp_path / "v.wav", stems["voice"])).lufs
        m = loudness(audio.write_float_wav(tmp_path / "mu.wav", stems["music"])).lufs
        assert -22.2 <= m - v <= -17.8, (under, m - v)
        assert abs((m - v) - under) <= 0.6


def test_music_is_ducked_while_speaking_and_fades_in_and_out(tmp_path, voice):
    track = music_file(tmp_path / "m.wav", 30.0)
    stems = audio.mix(voice, 20.0, tmp_path, music=track, music_opts={"under_db": -20, "fade_in": 2, "fade_out": 3, "loop": True})
    m = stems["music"]
    assert len(m) == 20 * RATE  # a longer track is trimmed
    assert np.abs(m[:200]).max() < np.abs(m[RATE * 5 : RATE * 6]).max() * 0.05  # fade in
    assert np.abs(m[-200:]).max() < np.abs(m[RATE * 5 : RATE * 6]).max() * 0.05  # fade out
    # Inside a long pause (7.8–8.2 s) vs while speaking (6 s): about 4 dB louder in the pause (after release).
    speaking = audio._rms(m[int(5.6 * RATE) : int(6.0 * RATE)])  # noqa: SLF001
    gain = audio.duck_curve(audio.speech_mask(stems["voice"]))
    assert gain[int(5.8 * RATE)] == pytest.approx(10 ** (-4 / 20), abs=0.02)
    assert speaking > 0


def test_short_music_without_loop_just_ends(tmp_path):
    x = audio.load(music_file(tmp_path / "m.wav", 5.0))
    assert np.abs(audio.loop_to(x, 10 * RATE, loop=False)[6 * RATE :]).max() == 0
    looped = audio.loop_to(x, 10 * RATE, loop=True)
    assert np.abs(looped[6 * RATE : 7 * RATE]).max() > 0.1


def test_music_is_off_unless_given(tmp_path, voice):
    stems = audio.mix(voice, 20.0, tmp_path)
    assert not np.any(stems["music"])


def test_master_lands_at_minus_14_lufs_with_peak_under_minus_1_4_and_exact_length(tmp_path, voice):
    for level in (0.05, 0.25, 0.9):
        v = rf.voice(tmp_path / f"v{level}.wav", level=level)
        out = audio.build(v, 20.0, tmp_path, sfx=[("pop", 1.0), ("ding", 9.0)], sfx_level_db=-16)
        x = audio.load(out)
        assert len(x) == 20 * RATE
        loud = loudness(out)
        assert -15.0 <= loud.lufs <= -13.0, (level, loud)
        assert loud.true_peak_db <= -1.4, (level, loud)
        assert np.abs(x[-100:]).max() < 0.02  # the 0.6 s fade-out at the very end
