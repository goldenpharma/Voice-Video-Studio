import json
from pathlib import Path

import numpy as np
import pytest

from studio_worker.voice import audio, mock
from studio_worker.voice.base import VoiceSettings, get_provider
from studio_worker.voice.chunking import chunk_script, split_paragraph, split_paragraphs, split_sentences

VECTORS = json.loads((Path(__file__).resolve().parents[2] / "shared" / "voice-chunking-vectors.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", VECTORS["chunk_script"], ids=lambda c: c["name"])
def test_chunking_matches_the_shared_vectors(case):
    assert chunk_script(case["script"], case["max_chars"]) == case["chunks"]


@pytest.mark.parametrize("case", VECTORS["split_sentences"], ids=lambda c: c["text"][:20])
def test_sentence_splitting_matches_the_shared_vectors(case):
    assert split_sentences(case["text"]) == case["sentences"]


def test_paragraphs_are_split_on_blank_lines_and_tidied():
    assert split_paragraphs("One\ntwo.\n\n\n  Three.  \n \nFour.") == ["One two.", "Three.", "Four."]
    assert split_paragraphs("   \n\n  ") == []


def test_a_long_paragraph_is_split_at_sentence_ends_and_never_over_the_limit():
    para = " ".join(f"Sentence number {i} is here." for i in range(40))
    parts = split_paragraph(para, 120)
    assert all(len(p) <= 120 for p in parts)
    assert all(p.endswith(".") for p in parts)
    assert " ".join(parts) == para


def test_a_single_huge_sentence_is_split_at_commas_or_spaces():
    sentence = ", ".join(["a fairly long clause about phones"] * 30) + "."
    parts = split_paragraph(sentence, 100)
    assert all(len(p) <= 100 for p in parts)
    assert " ".join(parts).replace("  ", " ") == sentence


def test_join_puts_exactly_the_pause_between_chunks():
    a, b, c = audio.tone(1.0, 300), audio.tone(0.5, 400), audio.tone(0.25, 500)
    joined, starts = audio.join([a, b, c], 0.35)
    gap = int(round(0.35 * audio.RATE))
    assert len(joined) == len(a) + len(b) + len(c) + 2 * gap
    assert starts == [0.0, round((len(a) + gap) / audio.RATE, 3), round((len(a) + len(b) + 2 * gap) / audio.RATE, 3)]
    assert np.all(joined[len(a) : len(a) + gap] == 0)
    assert audio.duration(joined) == pytest.approx(1.0 + 0.5 + 0.25 + 0.7, abs=0.001)


def test_join_of_one_chunk_has_no_pause_and_of_none_is_empty():
    a = audio.tone(0.5, 300)
    joined, starts = audio.join([a], 0.8)
    assert len(joined) == len(a) and starts == [0.0]
    assert len(audio.join([], 0.35)[0]) == 0


def test_wav_and_mp3_round_trip_at_48k_mono(tmp_path):
    samples = audio.tone(2.0, 440)
    wav = audio.write_wav(tmp_path / "t.wav", samples)
    back = audio.decode_file(wav)
    assert abs(len(back) - len(samples)) <= 1
    mp3 = audio.write_mp3(wav, tmp_path / "t.mp3")
    assert mp3.stat().st_size > 1000
    assert abs(audio.duration(audio.decode_file(mp3)) - 2.0) < 0.1


def test_md5_and_peaks():
    a = audio.tone(0.5, 300)
    assert audio.md5(a) == audio.md5(a.copy())
    assert audio.md5(a) != audio.md5(audio.tone(0.5, 301))
    p = audio.peaks(a, 50)
    assert len(p) == 50 and max(p) <= 1.0 and max(p) == pytest.approx(0.3, abs=0.01)


def test_mock_provider_makes_beeps_and_its_check_hears_the_text():
    provider = get_provider("mock")
    r = provider.synthesize("Hello there big world.", "x", VoiceSettings())
    samples = audio.decode(r.audio, r.fmt)
    assert r.chars == len("Hello there big world.")
    assert audio.duration(samples) == pytest.approx(4 * 0.30, abs=0.01)
    assert mock.heard(samples) == "Hello there big world."
    assert mock.heard(audio.tone(0.2, 999)) == ""


def test_voice_mock_env_swaps_every_provider(monkeypatch):
    monkeypatch.setenv("VOICE_MOCK", "1")
    p = get_provider("sarvam")
    assert p.name == "mock" and p.capabilities.max_chars == 1400 and p.capabilities.languages == ("ta",)


def test_settings_are_clamped():
    s = VoiceSettings.from_input({"speed": 9, "stability": -5, "style": "x"})
    assert (s.speed, s.stability, s.style, s.similarity) == (1.3, 0.0, 0.0, 75.0)
