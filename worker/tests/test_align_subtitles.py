"""Clean transcript, SRT writer (cue and line limits), caption drawing and captions.preview."""

import json
import subprocess
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from studio_worker.align.srt import MAX_CUE_CHARS, MAX_LINE_CHARS, make_cues, split_lines, to_srt
from studio_worker.align.transcript import clean_transcript, fix_word
from studio_worker.align.uk_us_data import UK_US
from studio_worker.common.runner import run_job
from studio_worker.render.captions import CaptionStyle, draw
from studio_worker.align.srt import Cue
from tests import audio_fixtures as fx
from tests.fake_app import FakeApp

ROOT = Path(__file__).resolve().parents[2]
SECRET = "a1" * 32
JOB = "11111111-2222-4333-8444-999999999999"

STYLES = {
    "clean-bar": {"mode": "line", "font": "Inter-SemiBold", "sizes": {"S": 40, "M": 50, "L": 62}, "color": "#FFFFFF", "box": {"color": "#18181C", "opacity": 0.62, "radius": 16, "pad_x": 26, "pad_y": 14}, "position": "bottom", "words_per_cue": 8},
    "bold-pop": {"mode": "pop", "font": "Inter-ExtraBold", "sizes": {"M": 72}, "color": "#FFFFFF", "highlight": "#D03F2D", "outline": {"color": "#000000", "width": 6}, "position": "middle", "words_per_cue": 3, "uppercase": True},
    "big-outline": {"mode": "line", "font": "Inter-Bold", "sizes": {"M": 76}, "outline": {"color": "#000000", "width": 8}, "position": "bottom", "lift": 0.12, "words_per_cue": 5},
    "typewriter": {"mode": "typewriter", "font": "Inter-Medium", "sizes": {"M": 50}, "outline": {"color": "#000000", "width": 4}, "position": "bottom", "words_per_cue": 8},
}


def timed(text: str, start: float = 0.0, step: float = 0.3, sentence: int = 0):
    out = []
    t = start
    for w in text.split():
        out.append({"w": w, "s": round(t, 3), "e": round(t + step - 0.05, 3), "i": sentence})
        t += step
    return out


# ---------------------------------------------------------------- clean transcript


def test_uk_list_matches_the_shared_file():
    shared = json.loads((ROOT / "shared" / "uk-us.json").read_text(encoding="utf-8"))["pairs"]
    assert shared == UK_US
    assert len(UK_US) >= 300


def test_clean_transcript_fixes_uk_spelling_brands_and_symbols():
    script = "# Intro\nThe colour of the Ampd phone was *grey*.\n\nIts behaviour  was odd [pause] in 2008.\n\nChapter 2: Colours\nCOLOUR matters."
    c = clean_transcript(script, ["Amp'd"])
    assert c.text == "The color of the Amp'd phone was gray. Its behavior was odd in 2008. COLOR matters."
    texts = [i["text"] for i in c.issues]
    assert "UK spelling fixed: colour → color (2 times)" in texts
    assert "UK spelling fixed: grey → gray" in texts
    assert "Brand spelling fixed: Ampd → Amp'd" in texts
    assert "Numbers kept as written in the script." in texts
    assert any(t.startswith("Left out 1 note in brackets") for t in texts)
    assert any(t.startswith("Removed stray symbols") for t in texts)
    assert c.left == []


def test_clean_transcript_lists_what_is_left_to_check():
    c = clean_transcript("Visit www.example.com for more. TODO add the price.")
    assert len(c.left) == 2


def test_fix_word_keeps_capitals_and_punctuation():
    assert fix_word("Colour,", []) == "Color,"
    assert fix_word("ampd.", ["Amp'd"]) == "Amp'd."


# ---------------------------------------------------------------- SRT


def test_cues_respect_the_cue_and_line_limits():
    long = " ".join(["Telecommunications"] * 3 + ["and", "the", "networks", "that", "carried", "every", "single", "call", "across", "America", "in", "those", "years"] * 3)
    cues = make_cues(timed(long))
    assert len(cues) > 3
    for c in cues:
        assert len(c.text) <= MAX_CUE_CHARS
        lines = split_lines(c.text.split())
        assert len(lines) <= 2
        assert all(len(l) <= MAX_LINE_CHARS for l in lines)
    # Words are never reordered or lost.
    assert " ".join(c.text for c in cues) == long


def test_cue_ends_at_next_cue_or_three_tenths_into_the_pause():
    words = timed("The first phone was heavy.", 0.0, sentence=0) + timed("Then it changed.", 5.0, sentence=1)
    cues = make_cues(words)
    assert [c.text for c in cues] == ["The first phone was heavy.", "Then it changed."]
    assert cues[0].end == pytest.approx(words[4]["e"] + 0.3)
    tight = timed("One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen", 0.0, 0.25)
    cs = make_cues(tight, max_chars=30)
    for a, b in zip(cs, cs[1:]):
        assert a.end <= b.start


def test_srt_format():
    srt = to_srt(make_cues(timed("Hello there.", 1.0) + timed("Bye now.", 62.5, sentence=1)))
    assert srt.startswith("1\n00:00:01,000 --> 00:00:01,850\nHello there.\n")
    assert "\n2\n00:01:02,500 --> " in srt


def test_split_lines_breaks_evenly_at_a_word():
    words = "Some companies did not survive the change and this is their story".split()
    a, b = split_lines(words)
    assert a + " " + b == " ".join(words)
    assert abs(len(a) - len(b)) <= 12


# ---------------------------------------------------------------- caption drawing


@pytest.mark.parametrize("slug", list(STYLES))
def test_each_style_draws_text_on_the_frame(slug):
    style = CaptionStyle.from_config(STYLES[slug], {"size": "M"})
    cue = Cue(0.0, 2.0, timed("Every word lands on time"))
    blank = Image.new("RGB", (960, 540), (250, 249, 246))
    out = draw(blank.copy(), cue, 1.0, style)
    assert out.size == (960, 540)
    assert out.tobytes() != blank.tobytes()


def test_bold_pop_paints_the_current_word_red():
    style = CaptionStyle.from_config(STYLES["bold-pop"])
    assert style.words_per_cue == 3 and style.highlight == (208, 63, 45)
    cue = Cue(0.0, 1.0, timed("one two three"))
    img = draw(Image.new("RGB", (960, 540), (250, 249, 246)), cue, 0.35, style)
    a = np.asarray(img).astype(int)
    reds = int(((a[..., 0] > 180) & (a[..., 1] < 90) & (a[..., 2] < 80)).sum())
    assert reds > 50


def test_typewriter_shows_more_as_time_goes_on():
    style = CaptionStyle.from_config(STYLES["typewriter"])
    cue = Cue(0.0, 3.0, timed("This line types itself on"))
    blank = Image.new("RGB", (960, 540), (250, 249, 246))

    def ink(t):
        a = np.asarray(draw(blank.copy(), cue, t, style)).astype(int)
        return int((np.abs(a - np.array([250, 249, 246])).sum(axis=2) > 0).sum())

    assert ink(0.1) < ink(0.8) < ink(2.0)


def test_options_change_position_size_and_words():
    s = CaptionStyle.from_config(STYLES["clean-bar"], {"position": "top", "size": "L", "max_words": 4})
    assert (s.position, s.size, s.words_per_cue) == ("top", 62, 4)
    pop = CaptionStyle.from_config(STYLES["bold-pop"], {"max_words": 8})
    assert pop.words_per_cue <= 4


# ---------------------------------------------------------------- captions.preview job


def test_captions_preview_job_makes_a_short_video(tmp_path):
    samples, words, _ = fx.speech(["The first phone was heavy.", "Then everything changed."], pause=0.5)
    app = FakeApp(SECRET)
    app.files["projects/p/voiceover_wav/v.wav"] = fx.wav(samples)
    tw = timed("The first phone was heavy.", 0.2) + timed("Then everything changed.", 2.4, sentence=1)
    req = {
        "job_id": JOB,
        "type": "captions.preview",
        "compute": "cpu",
        "input": {"style": STYLES["bold-pop"], "options": {"size": "M"}, "words": tw, "t0": 0.0, "seconds": 3, "small": True, "file_urls": {"audio": "https://app.test/files/projects/p/voiceover_wav/v.wav"}},
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done", body
    assert [f["kind"] for f in body["files"]] == ["captions_preview"]
    mp4 = next(v for k, v in app.storage.items() if k.endswith(".mp4"))
    p = tmp_path / "out.mp4"
    p.write_bytes(mp4)
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True)
    assert float(probe.stdout.strip()) == pytest.approx(3.0, abs=0.2)


def test_align_run_returns_transcript_and_srt(tmp_path):
    from studio_worker.align import transcribe as tr

    sents = ["The colour was grey.", "Then the Ampd phone came."]
    samples, words, _ = fx.speech(sents)
    tr.MOCK_WORDS[:] = words
    heard = tr.mock_words(samples, "en-US")
    tr.MOCK_WORDS.clear()
    app = FakeApp(SECRET)
    req = {
        "job_id": JOB,
        "type": "align.run",
        "compute": "cpu",
        "input": {"script": " ".join(sents), "words": heard, "pauses": [[1.4, 1.9]], "duration": len(samples) / fx.RATE, "brand_terms": ["Amp'd"]},
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    r = body["result"]
    assert r["clean_text"] == "The color was gray. Then the Amp'd phone came."
    assert "The color was gray." in r["srt"] and "Amp'd" in r["srt"]
    assert r["srt"].startswith("1\n00:00:00,")
