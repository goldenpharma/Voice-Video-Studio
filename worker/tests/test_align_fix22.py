"""Fix 22: sentence cuts land between sentences, never inside a sentence's own words, and short pauses are found.

The two fixtures are the real heard words, pauses and scripts of the owner's 2-minute samples (English N-Gage and
Tamil billing software), saved from the live alignment jobs so the tests make no live calls.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from studio_worker.align import measure
from studio_worker.align.aligner import align, in_pause

FIX = Path(__file__).parent / "fixtures" / "align"


def _load(name: str) -> dict:
    d = json.loads((FIX / f"{name}.json").read_text(encoding="utf-8"))
    d["words"] = [{"w": w, "s": s, "e": e, "p": p} for w, s, e, p in d["words"]]
    d["pauses"] = [tuple(p) for p in d["pauses"]]
    return d


def _run(d: dict, pauses: list[tuple[float, float]] | None = None):
    return align(d["script"], d["words"], d["pauses"] if pauses is None else pauses, d["duration"], d["language"], {}, {})


def _off_pause(result) -> list[int]:
    return [s["i"] for s in result.sentences if not s["in_pause"]]


def test_english_ngage_still_has_no_cuts_off_a_pause():
    result = _run(_load("en_ngage"))
    assert len(result.sentences) == 30
    assert _off_pause(result) == []
    # The app's own check: every start after the first lies in a pause it is given.
    for s in result.sentences[1:]:
        assert in_pause(s["t0"], result.pauses)


def test_tamil_first_cut_is_after_the_question_not_in_its_breath():
    """The live report: sentence 1's words run 0.18-3.78 s with a breath pause at 1.35-1.86 s; the old wide snap put
    the cut at 1.74 s (a 1.7 s scene). The cut must stay after the last word of the sentence."""
    result = _run(_load("ta_billing"))
    first = result.sentences[0]
    assert first["t1"] >= 3.6
    assert not (1.35 <= first["t1"] <= 1.86)


def test_tamil_no_cut_inside_a_sentences_own_words():
    d = _load("ta_billing")
    result = _run(d)
    by_sentence: dict[int, list[dict]] = {}
    for w in result.words:
        by_sentence.setdefault(w["i"], []).append(w)
    for s in result.sentences[1:]:
        before, after = by_sentence.get(s["i"] - 1), by_sentence.get(s["i"])
        if not before or not after:
            continue
        # Between the end of the earlier sentence's last word and the start of the next one's first (±0.15 s).
        assert before[-1]["s"] - 0.15 <= s["t0"] <= after[0]["s"] + 0.15, (s["i"], s["t0"])
    # No 0.5 s scene from a cut pulled into the middle of a sentence (scene 15 of the report); the shortest is the
    # one-word "நன்றி." at the end.
    assert min(s["t1"] - s["t0"] for s in result.sentences) >= 0.8


def test_tamil_all_cuts_on_a_pause_once_the_short_gaps_are_found():
    """Sarvam leaves a short quiet gap after every sentence that the old -38 dB / 0.4 s rule missed. With those gaps
    measured (here: 0.2 s after each sentence's last heard word), every cut lands on a pause."""
    d = _load("ta_billing")
    plain = _run(d)
    assert len(_off_pause(plain)) > 0  # the saved list (15 pauses in 100 s) misses most sentence gaps
    # The heard words between sentences touch (whisper closes the gaps), so the plain run cuts where one sentence's
    # heard words end and the next begin; a real short gap sits there in the audio.
    gaps = [(round(s["t0"] - 0.1, 3), round(s["t0"] + 0.1, 3)) for s in plain.sentences[1:]]
    result = _run(d, measure.merge_pauses(d["pauses"], gaps))
    assert _off_pause(result) == []
    for a, b in zip(plain.sentences, result.sentences):
        assert abs(a["t0"] - b["t0"]) <= 0.2


def test_gap_between_sentences_counts_as_a_pause_when_80ms_or_longer():
    script = "The first line is here. The second line follows now."
    words = [
        {"w": "The", "s": 0.1, "e": 0.3, "p": 1}, {"w": "first", "s": 0.3, "e": 0.6, "p": 1},
        {"w": "line", "s": 0.6, "e": 0.9, "p": 1}, {"w": "is", "s": 0.9, "e": 1.0, "p": 1},
        {"w": "here.", "s": 1.0, "e": 1.4, "p": 1},
        {"w": "The", "s": 1.52, "e": 1.7, "p": 1}, {"w": "second", "s": 1.7, "e": 2.0, "p": 1},
        {"w": "line", "s": 2.0, "e": 2.3, "p": 1}, {"w": "follows", "s": 2.3, "e": 2.7, "p": 1},
        {"w": "now.", "s": 2.7, "e": 3.0, "p": 1},
    ]
    result = align(script, words, [(0.45, 0.6)], 3.2, "en-US", {}, {})
    cut = result.sentences[1]["t0"]
    assert 1.4 <= cut <= 1.52
    assert result.sentences[1]["in_pause"]
    assert any(a <= 1.4 + 0.01 and b >= 1.52 - 0.01 for a, b in result.pauses)


def _voice(rate: int, floor_db: float, gaps: list[tuple[float, float]], seconds: float = 6.0) -> np.ndarray:
    rng = np.random.default_rng(7)
    t = np.arange(int(seconds * rate)) / rate
    speech = 0.3 * np.sin(2 * np.pi * 220 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * 3 * t))
    noise = rng.normal(0, 10 ** (floor_db / 20), t.size)
    out = speech + noise
    for a, b in gaps:
        out[int(a * rate) : int(b * rate)] = noise[int(a * rate) : int(b * rate)]
    return out.astype(np.float32)


def test_quiet_runs_finds_short_gaps_over_a_noisy_floor():
    rate = 16000
    gaps = [(1.0, 1.18), (2.5, 2.9), (4.0, 4.1)]  # 180 ms, 400 ms and a 100 ms gap that is too short
    found = measure.quiet_runs(_voice(rate, -45.0, gaps), rate)
    assert any(abs(a - 1.0) < 0.03 and abs(b - 1.18) < 0.03 for a, b in found)
    assert any(abs(a - 2.5) < 0.03 and abs(b - 2.9) < 0.03 for a, b in found)
    assert not any(a < 4.1 and b > 4.0 for a, b in found)


def test_quiet_runs_on_a_clean_tts_voice():
    rate = 16000
    # Lead-in and tail silence as a TTS voice has them, and one short 160 ms gap between sentences.
    found = measure.quiet_runs(_voice(rate, -90.0, [(0.0, 0.5), (3.0, 3.16), (5.5, 6.0)]), rate)
    assert any(abs(a - 3.0) < 0.03 and abs(b - 3.16) < 0.03 for a, b in found)


def test_quiet_threshold_follows_the_voiceovers_own_floor():
    assert measure.quiet_threshold(np.array([-90.0] * 50 + [-20.0] * 50)) == -60.0  # clean: 40 dB under speech
    assert measure.quiet_threshold(np.array([-50.0] * 50 + [-20.0] * 50)) == -40.0  # noisy: 10 dB over the floor
    assert measure.quiet_threshold(np.array([-25.0] * 100)) is None  # no speech over the floor


def test_merge_pauses_joins_overlaps():
    assert measure.merge_pauses([(1.0, 1.5)], [(1.4, 1.7), (3.0, 3.2)]) == [(1.0, 1.7), (3.0, 3.2)]
