"""align.run: forced alignment, pause snapping, chapters and changed-line reports (mock words, synthetic audio)."""

import pytest

from studio_worker.align import transcribe as tr
from studio_worker.align.aligner import align, interpolate, parse_script, plain_script, snap
from studio_worker.common.runner import run_job
from tests import audio_fixtures as fx
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-888888888888"

SCRIPT = """# The brick
The first phone was heavy. It weighed more than a brick and cost a fortune.

Then everything changed for good in 1999.

Chapter 2: Small and cheap
Phones became small and cheap and everyone loved them. Everyone wanted one right away.

## The end
Some companies did not survive the change. This is their story."""

# What was actually said: sentence 4 (index 3) was changed while recording.
SAID = [
    "The first phone was heavy.",
    "It weighed more than a brick and cost a fortune.",
    "Then everything changed for good in 1999.",
    "Handsets turned tiny while prices kept falling fast.",
    "Everyone wanted one right away.",
    "Some companies did not survive the change.",
    "This is their story.",
]


def heard_words(samples, words):
    tr.MOCK_WORDS[:] = words
    out = tr.mock_words(samples, "en-US")
    tr.MOCK_WORDS.clear()
    return out


def measured(samples):
    from studio_worker.align import measure
    from studio_worker.voice import audio

    import tempfile
    from pathlib import Path

    with tempfile.TemporaryDirectory() as d:
        p = audio.write_wav(Path(d) / "a.wav", samples)
        pauses, _ = measure.pauses(p, audio.duration(samples))
    return pauses


@pytest.fixture(scope="module")
def case():
    samples, words, starts = fx.speech(SAID, pause=0.6)
    duration = len(samples) / fx.RATE
    pauses = measured(samples)
    hw = heard_words(samples, words)
    return {"samples": samples, "duration": duration, "pauses": pauses, "words": hw, "starts": starts}


def test_parse_script_finds_headings_and_sentences():
    sents = parse_script(SCRIPT)
    assert [s.text for s in sents] == [
        "The first phone was heavy.",
        "It weighed more than a brick and cost a fortune.",
        "Then everything changed for good in 1999.",
        "Phones became small and cheap and everyone loved them.",
        "Everyone wanted one right away.",
        "Some companies did not survive the change.",
        "This is their story.",
    ]
    assert [s.heading for s in sents] == ["The brick", None, None, "Small and cheap", None, "The end", None]
    assert [s.para for s in sents] == [0, 0, 1, 2, 2, 3, 3]
    assert "#" not in plain_script(SCRIPT) and "Chapter" not in plain_script(SCRIPT)


def test_changed_sentence_is_reported_as_an_unmatched_run(case):
    a = align(SCRIPT, case["words"], case["pauses"], case["duration"])
    assert len(a.unmatched_runs) == 1
    run = a.unmatched_runs[0]
    assert run["script"].startswith("Phones became small and cheap")
    assert "Handsets turned tiny" in run["heard"]
    assert run["sentences"] == [3]
    assert run["t0"] == pytest.approx(case["starts"][3], abs=0.6)
    assert a.sentences[3]["matched"] is False
    assert all(s["matched"] for i, s in enumerate(a.sentences) if i != 3)
    assert 60 <= a.match_percent < 100
    assert 75 <= a.heard_percent < 100


def test_every_cut_lies_inside_a_pause(case):
    a = align(SCRIPT, case["words"], case["pauses"], case["duration"])
    for s in a.sentences[1:]:
        assert any(p0 - 1e-6 <= s["t0"] <= p1 + 1e-6 for p0, p1 in case["pauses"]), s
        # The cut is just before speech resumes.
        start = case["starts"][s["i"]]
        assert start - 0.2 <= s["t0"] <= start + 0.01


def test_sentences_tile_the_audio(case):
    a = align(SCRIPT, case["words"], case["pauses"], case["duration"])
    assert a.sentences[0]["t0"] == 0.0
    total = sum(s["t1"] - s["t0"] for s in a.sentences)
    assert total == pytest.approx(case["duration"], abs=0.05)
    for x, y in zip(a.sentences, a.sentences[1:]):
        assert x["t1"] == y["t0"]


def test_chapters_come_from_headings_and_start_at_their_sentence(case):
    a = align(SCRIPT, case["words"], case["pauses"], case["duration"])
    assert [(c["no"], c["title"], c["sentence_index"]) for c in a.chapters] == [(1, "The brick", 0), (2, "Small and cheap", 3), (3, "The end", 5)]
    assert a.chapters[0]["t0"] == 0.0
    assert a.chapters[1]["t0"] == a.sentences[3]["t0"]
    assert [s["chapter_no"] for s in a.sentences] == [1, 1, 1, 2, 2, 3, 3]


def test_manual_override_wins(case):
    a = align(SCRIPT, case["words"], case["pauses"], case["duration"], overrides={"2": 4.0})
    assert a.sentences[2]["t0"] == 4.0
    assert a.sentences[1]["t1"] == 4.0


def test_timed_words_follow_the_script_spelling(case):
    a = align(SCRIPT, case["words"], case["pauses"], case["duration"])
    assert a.words[0]["w"] == "The"
    assert [w["w"] for w in a.words if w["i"] == 2][-1] == "1999."
    assert all(w["s"] <= w["e"] for w in a.words)
    assert all(x["s"] <= y["s"] for x, y in zip(a.words, a.words[1:]))


def test_interpolate_and_snap_rules():
    assert interpolate(5, {1: 1.0, 3: 2.0}) == [0.7, 1.0, 1.5, 2.0, 2.3]
    assert snap(5.0, [(4.0, 4.7)]) == (pytest.approx(4.58), True)
    assert snap(5.0, [(1.0, 2.0)]) == (pytest.approx(4.9), False)  # no pause near: just before the word
    # Nearest pause end wins, inside −1.5…+0.6 s.
    assert snap(5.0, [(3.0, 3.6), (4.5, 5.3)])[0] == pytest.approx(5.18)


def test_align_run_job_end_to_end(tmp_path, case):
    app = FakeApp(SECRET)
    req = {
        "job_id": JOB,
        "type": "align.run",
        "compute": "cpu",
        "input": {
            "voiceover_id": "v1",
            "script": SCRIPT,
            "script_version": 3,
            "words": case["words"],
            "pauses": case["pauses"],
            "duration": case["duration"],
            "language": "en-US",
        },
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done", body
    r = body["result"]
    assert r["script_version"] == 3
    assert len(r["sentences"]) == 7
    assert len(r["unmatched_runs"]) == 1
    assert len(r["chapters"]) == 3


def test_align_run_without_words_fails_with_no_speech(tmp_path):
    app = FakeApp(SECRET)
    req = {"job_id": JOB, "type": "align.run", "compute": "cpu", "input": {"script": "Hi there.", "words": [], "duration": 3}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "no_speech"


def test_align_run_measures_short_pauses_from_the_voice_file(tmp_path):
    """Fix 22: 0.2 s gaps between sentences are too short for the -38 dB / 0.4 s rule. With the voice file sent,
    align.run measures them against the voice's own floor and every cut lands on one."""
    said = ["The first phone was heavy.", "It weighed more than a brick.", "Then everything changed for good.", "This is their story."]
    samples, words, starts = fx.speech(said, pause=0.2)
    duration = len(samples) / fx.RATE
    saved = measured(samples)
    assert not any(a <= starts[1] <= b + 0.05 for a, b in saved)  # the old rule missed the gap
    # Heard words that touch, as whisper gives them for the Tamil sample: the gap is only in the audio.
    hw = heard_words(samples, words)
    for x, y in zip(hw, hw[1:]):
        x["e"] = y["s"]
    app = FakeApp(SECRET)
    app.files["projects/p/voiceover_wav/vo.wav"] = fx.wav(samples)
    req = {
        "job_id": JOB,
        "type": "align.run",
        "compute": "cpu",
        "input": {
            "voiceover_id": "v1",
            "script": " ".join(said),
            "words": hw,
            "pauses": saved,
            "duration": duration,
            "language": "en-US",
            "file_urls": {"audio": "https://app.test/files/projects/p/voiceover_wav/vo.wav"},
        },
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done", body
    r = body["result"]
    assert all(s["in_pause"] for s in r["sentences"])
    for s in r["sentences"][1:]:
        assert starts[s["i"]] - 0.25 <= s["t0"] <= starts[s["i"]] + 0.01
        assert any(a - 0.05 <= s["t0"] <= b + 0.05 for a, b in r["pauses"])
