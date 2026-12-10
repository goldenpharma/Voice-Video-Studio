"""The speech check: first words + overall match + same-audio fingerprint."""

import numpy as np
import pytest

from studio_worker.common.runner import run_job
from studio_worker.voice import audio, mock
from studio_worker.voice.verify import WHISPER_MODELS, compare, duplicate_groups, normalise
from tests.fake_app import FakeApp

SECRET = "e" * 64
JOB = "11111111-2222-4333-8444-777777777777"


def test_normalise_says_numbers_as_words_and_drops_punctuation():
    assert normalise("In 2004, Motorola's RAZR sold 130 million!") == [
        "in", "two", "thousand", "and", "four", "motorolas", "razr", "sold", "one", "hundred", "and", "thirty", "million",
    ]
    assert normalise("The 3rd phone—a flip-phone.") == ["the", "third", "phone", "a", "flip", "phone"]
    assert normalise("Version 2.5 shipped") == ["version", "two", "point", "five", "shipped"]


def test_tamil_text_is_compared_without_number_words():
    assert normalise("தமிழ் 2024.", "ta") == ["தமிழ்", "2024"]


def test_a_good_match_passes():
    r = compare("In 2004, Motorola sold the RAZR to everyone.", "In 2004 Motorola sold the Razr to everyone")
    assert r.ok and r.first_ok and r.match_percent == 100.0 and r.note is None


def test_four_of_the_first_six_words_are_needed():
    sent = "The first phone was very heavy and slow to use."
    assert compare(sent, "A first phone is very heavy and slow to use.").ok  # 4 of 6 match
    r = compare(sent, "Our worst handset is so heavy and slow to use.")  # only "heavy" in the first 6
    assert not r.ok and not r.first_ok
    assert r.note == "Expected to start with 'The first phone was very heavy…' but heard 'Our worst handset is so heavy…'"


def test_seventy_percent_of_all_words_are_needed():
    sent = "one two three four five six seven eight nine ten"
    assert compare(sent, "one two three four five six seven x y z").match_percent == 70.0
    assert compare(sent, "one two three four five six seven x y z").ok
    r = compare(sent, "one two three four five six x y z w")
    assert not r.ok and r.first_ok and r.note == "Only 60% of the words matched what was heard."


def test_nothing_heard_says_so():
    r = compare("Hello there.", "")
    assert not r.ok and r.note == "Nothing was heard in this paragraph."


def test_short_paragraphs_need_proportionally_fewer_first_words():
    assert compare("Hi there.", "Hi there").ok
    assert not compare("Hi there.", "Bye now").ok


def test_duplicate_fingerprints_are_grouped():
    assert duplicate_groups({0: "a", 1: "b", 2: "a", 3: "c", 4: "b", 5: ""}) == [[0, 2], [1, 4]]
    assert duplicate_groups({0: "a", 1: "b"}) == []


def test_models_for_each_language():
    assert WHISPER_MODELS == {"en-US": "distil-large-v3", "ta": "large-v3"}


def test_a_swapped_chunk_is_caught(tmp_path, monkeypatch):
    """The voice service hands back paragraph 1's audio for paragraph 2: the check must not pass it."""
    monkeypatch.setenv("VOICE_MOCK", "1")
    original = mock.MockProvider.synthesize

    def swapped(self, text, voice, settings, language="en-US"):
        if text.startswith("Then"):
            text = "The first phone was heavy and very slow."
        return original(self, text, voice, settings, language)

    monkeypatch.setattr(mock.MockProvider, "synthesize", swapped)
    chunks = [
        {"idx": 0, "paragraph": 0, "text": "The first phone was heavy and very slow.", "spoken": "The first phone was heavy and very slow."},
        {"idx": 1, "paragraph": 1, "text": "Then everything changed for good in 2007.", "spoken": "Then everything changed for good in 2007."},
    ]
    app = FakeApp(SECRET)
    req = {"job_id": JOB, "type": "voice.generate", "compute": "gpu", "input": {"provider": "kokoro", "voice": "af_heart", "chunks": chunks}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    c0, c1 = body["result"]["chunks"]
    # The swapped paragraph is heard as the wrong words, and it is the same audio as paragraph 1.
    assert c1["status"] == "check"
    assert c0["status"] == "check" and c0["note"] == "Check this — same audio twice"
    assert c1["note"] == "Check this — same audio twice"
    assert c0["md5"] == c1["md5"]
    assert c1["heard"] == "The first phone was heavy and very slow."
    assert c1["match_percent"] < 70


def test_whisper_check_resamples_to_16k(monkeypatch):
    from studio_worker.voice import verify

    seen = {}

    class FakeModel:
        def transcribe(self, pcm, **kw):
            seen["n"], seen["lang"] = len(pcm), kw["language"]

            class Seg:
                text = " hello world "

            return [Seg()], None

    monkeypatch.setattr(verify, "_whisper", lambda language: FakeModel())
    out = verify.whisper_transcribe(audio.tone(1.0, 300), "ta")
    assert out == "hello world" and seen == {"n": 16000, "lang": "ta"}
    assert isinstance(np.zeros(1), np.ndarray)
