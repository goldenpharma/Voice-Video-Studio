"""Tamil timing (live Tamil sample, 11/12/2026): loanwords in Tamil letters match the English letters the speech
check writes, no sentence gets 0 s, and cuts land in real pauses."""

import pytest

from studio_worker.align.aligner import _give_room, align, in_pause
from studio_worker.align.loanwords import cross_script, romanise, sound_key, spell_initials
from studio_worker.scenes.validate import spelling_problems
from studio_worker.voice.verify import compare

# Script in Tamil letters; the speech check heard the loanwords in English letters (as whisper large-v3 does).
SCRIPT_SENTENCES = [
    "இன்று நாம் பில்லிங் சாஃப்ட்வேர் பற்றி பார்ப்போம்.",
    "முதல் பிரச்சனை ஆர்டர்.",
    "இரண்டாவது பிரச்சனை கணக்கு.",
    "மூன்றாவது பிரச்சனை ஸ்டாக்.",
    "நான்காவது ஜிஎஸ்டி.",
    "கம்ப்யூட்டர் வேர்ல்ட் உங்களுக்கு உதவும்.",
]
HEARD_SENTENCES = [
    "இன்று நாம் billing software பற்றி பார்ப்போம்",
    "முதல் பிரச்சனை order",
    "இரண்டாவது பிரச்சனை கணக்கு",
    "மூன்றாவது பிரச்சனை stock",
    "நான்காவது GST",
    "Computer World உங்களுக்கு உதவும்",
]
WORD = 0.45
GAP = 0.05
PAUSE = 0.7


def timed(sentences: list[str]):
    """Heard words with times, the pauses between sentences, each sentence's first-word time and the length."""
    words, pauses, starts = [], [], []
    t = 0.2
    for k, s in enumerate(sentences):
        if k:
            pauses.append((round(t, 3), round(t + PAUSE, 3)))
            t += PAUSE
        starts.append(round(t, 3))
        for w in s.split():
            words.append({"w": w, "s": round(t, 3), "e": round(t + WORD, 3)})
            t += WORD + GAP
    return words, pauses, starts, round(t + 0.5, 3)


def test_loanwords_in_tamil_letters_and_english_letters_have_the_same_sound_key():
    pairs = {
        "சாஃப்ட்வேர்": "software", "ஸ்டாக்": "stock", "ஆர்டர்": "order", "கம்ப்யூட்டர்": "computer",
        "வேர்ல்ட்": "world", "பில்லிங்": "billing",
    }
    for tamil, latin in pairs.items():
        assert sound_key(romanise(tamil)) == sound_key(latin), (tamil, latin)
    assert spell_initials("GST") == "jiesti" and sound_key(romanise("ஜிஎஸ்டி")) == sound_key("jiesti")
    # With a Tamil ending ("in the software", "the stock"):
    a, b = cross_script(["சாஃப்ட்வேரில்", "ஸ்டாக்கை"], ["software", "stock"])
    assert a == b
    # Ordinary Tamil words are left alone, and unrelated words do not match.
    a, b = cross_script(["பிரச்சனை", "கணக்கு"], ["stock", "பிரச்சனை"])
    assert a[0] == b[1] and a[1] != b[0]
    assert spell_initials("Stock") is None


def test_script_match_check_counts_loanwords_as_matched():
    r = compare(" ".join(SCRIPT_SENTENCES), " ".join(HEARD_SENTENCES), "ta")
    assert r.ok and r.match_percent == 100.0
    r = compare("இது கம்ப்யூட்டர் வேர்ல்ட் சேனல்.", "இது Computer World சேனல்", "ta")
    assert r.match_percent == 100.0


def test_tamil_sentences_are_timed_on_their_words_and_cut_in_pauses():
    words, pauses, starts, duration = timed(HEARD_SENTENCES)
    a = align("\n\n".join(SCRIPT_SENTENCES), words, pauses, duration, "ta")
    assert a.match_percent == 100.0
    assert a.unmatched_runs == []
    for s in a.sentences[1:]:
        assert s["in_pause"] is True
        assert in_pause(s["t0"], pauses)
        assert starts[s["i"]] - 0.2 <= s["t0"] <= starts[s["i"]] + 0.01
    for s in a.sentences:
        assert s["t1"] - s["t0"] >= 0.5


def test_no_sentence_gets_zero_seconds_even_when_the_words_are_not_matched():
    # Nothing matches (heard as gibberish): interpolation squeezes the short sentences together.
    words, pauses, _, duration = timed(["ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ ஆ"] + ["ஈ"] * 5)
    a = align("\n\n".join(SCRIPT_SENTENCES), words, pauses, duration, "ta")
    lengths = [s["t1"] - s["t0"] for s in a.sentences]
    assert min(lengths) >= 0.5, lengths
    assert a.sentences[-1]["t1"] == pytest.approx(duration, abs=0.001)


def test_give_room_moves_the_next_cut_to_a_later_pause():
    pauses = [(4.8, 5.4), (7.0, 7.6), (11.0, 11.4)]
    # Sentence 1 has 0.05 s (two sentences snapped to the same pause).
    out = _give_room([0.0, 5.28, 5.33, 11.28], [0.5, 0.9, 0.9, 0.9], pauses, 15.0, set())
    assert out[2] == pytest.approx(7.48)  # the cut point of the next pause
    assert all(y - x >= 0.9 - 1e-9 for x, y in zip(out[1:], out[2:]))
    # A hand-set cut never moves.
    out = _give_room([0.0, 5.28, 5.33, 11.28], [0.5, 0.9, 0.9, 0.9], pauses, 15.0, {2})
    assert out[2] == 5.33


def test_tamil_on_screen_words_keep_their_vowel_signs_and_skip_the_english_dictionary():
    texts = ["ஒப்பந்தம் உடனடி ரகசியம் சம்பளம் பணம்", "Teh stock"]
    english = lambda w: w.lower() in {"stock"}  # noqa: E731
    assert spelling_problems(texts, "", [], english) == ["Teh"]
