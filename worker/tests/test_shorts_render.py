"""Phase 14 task 3: shorts.render makes 1080×1920 Shorts — Fit and Fill, big captions, 30 ms fades at the pauses, mastered
to −14 LUFS / −1.5 dBTP with picture and sound within 50 ms (rule 16), at most 60 s — and shorts.zip packs them.
Snapshot stills cover each Fit background (paper, cards, dark, blurred) and Fill."""

import io
import json
import subprocess
import zipfile

import numpy as np
import pytest
from PIL import Image

from studio_worker.common.runner import run_job
from studio_worker.jobs.shorts import preroll_start, short_words, still_image
from studio_worker.render import audio as raudio
from studio_worker.render.encode import durations
from studio_worker.shorts import frame as fr
from studio_worker.shorts import moments as mm
from tests import audio_fixtures as fx
from tests.edit_fixtures import recording
from tests.fake_app import FakeApp
from tests.snap import check, sheet

SECRET = "e5" * 32
JOB = "11111111-2222-4333-8444-eeeeeeeeeeee"
SENTENCES = [
    "Why did this phone fail so fast?",
    "The answer starts in one small office.",
    "The engineers wanted to wait a year.",
    "The managers wanted it on the shelves.",
    "They shipped it with a weak battery.",
    "Sales dropped by half in a month.",
    "That is the part nobody talks about.",
]


def timed(sentences, pause, lead=0.2):
    words, pauses, sents, pos = [], [[0.0, lead]], [], lead
    for si, s in enumerate(sentences):
        if si > 0:
            pauses.append([round(words[-1]["e"] + fx.GAP, 3), round(pos + pause, 3)])
            pos += pause
        first = len(words)
        for w in s.split():
            words.append({"w": w, "s": round(pos, 3), "e": round(pos + fx.WORD, 3)})
            pos += fx.WORD + fx.GAP
        sents.append({"text": s, "t0": words[first]["s"], "t1": words[-1]["e"]})
    return words, pauses, sents


@pytest.fixture(scope="module")
def source(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("shorts")
    samples, spoken, _ = fx.speech(SENTENCES, pause=0.9)
    words, pauses, sents = timed(SENTENCES, 0.9)
    assert [w["w"] for w in words] == spoken
    duration = len(samples) / fx.RATE
    pauses.append([round(words[-1]["e"] + fx.GAP, 3), round(duration, 3)])
    rec = recording(tmp, samples, size="1920x1080")
    return {"path": rec, "bytes": rec.read_bytes(), "words": words, "pauses": pauses, "sentences": sents, "duration": duration}


BOLD_POP = {"mode": "pop", "font": "Inter-ExtraBold", "sizes": {"S": 58, "M": 72, "L": 90}, "color": "#FFFFFF", "highlight": "#D03F2D",
            "outline": {"color": "#000000", "width": 6}, "box": None, "position": "middle", "words_per_cue": 3, "max_lines": 1, "uppercase": True}


def window(src):
    """A 15–60 s window on the source's own pauses (the source is short, so take everything from the start)."""
    starts = mm.start_points(src["pauses"], src["duration"])
    ends = mm.end_points(src["pauses"], src["duration"])
    t0 = starts[0]
    t1 = max(e for e in ends if e - t0 <= 60)
    assert t1 - t0 >= 15
    return t0, t1


def run(app, data, tmp_path, kind="shorts.render"):
    req = {"job_id": JOB, "type": kind, "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    assert body["status"] == "done", body
    return body


def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "json", str(path)], capture_output=True, check=True)
    return json.loads(r.stdout)["streams"][0]


def frame_at(path, t):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t}", "-i", str(path), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(1920, 1080, 3)


def test_fit_and_fill_shorts_are_tall_loud_enough_in_sync_and_captioned(source, tmp_path):
    app = FakeApp(SECRET)
    app.files["projects/p/render_full/v.mp4"] = source["bytes"]
    t0, t1 = window(source)
    scenes = [{"t0": 0.0, "t1": 6.0, "x": 0.2}, {"t0": 6.0, "t1": 12.0, "x": 0.8}, {"t0": 12.0, "t1": source["duration"]}]
    data = {
        "source_id": "src1", "look": "doodle", "channel_name": "Handset Graveyard", "duration": source["duration"],
        "pauses": source["pauses"], "words": source["words"], "scenes": scenes,
        "file_urls": {"source": "https://app.test/files/projects/p/render_full/v.mp4"},
        "shorts": [
            {"id": "a", "t0": t0, "t1": t1, "framing": "fit", "show_channel_name": True, "captions": {"style": BOLD_POP, "options": {"size": "L"}}},
            {"id": "b", "t0": t0, "t1": t1, "framing": "fill", "follow_action": True, "captions": {"style": BOLD_POP, "options": {"size": "L"}}},
        ],
    }
    body = run(app, data, tmp_path)
    res = body["result"]["shorts"]
    assert [r["ok"] for r in res] == [True, True]
    assert sorted(f["kind"] for f in body["files"]) == ["short_video", "short_video"]
    for r in res:
        out = tmp_path / f"{r['id']}.mp4"
        out.write_bytes(app.storage[r["video_path"]])
        p = probe(out)
        assert (p["width"], p["height"]) == (1080, 1920)
        assert p["r_frame_rate"] == "30/1"
        v, a = durations(out)
        assert abs(v - a) <= 0.05
        assert v <= 60 and v == pytest.approx(t1 - t0, abs=0.05)
        # Rule 16, measured on the finished Short.
        assert r["lufs"] == pytest.approx(-14, abs=1.0)
        assert r["true_peak_db"] <= -1.4
        assert all(c["ok"] for c in r["auto_checks"])
        # Sound starts and ends with a fade (silent pause there, no click).
        y = raudio.load(out)
        assert float(np.max(np.abs(y[:240]))) < 0.05 and float(np.max(np.abs(y[-240:]))) < 0.05
    # Follow the action: the window moves from the left scene's centre to the right one's.
    keys = res[1]["follow_keys"]
    assert list(keys[0]) == [0.0, 0.2] and keys[1][1] == 0.8
    # Big captions are drawn in the lower third: white/red text pixels around y = 1,300 while a word is said.
    fit = tmp_path / "a.mp4"
    w0 = short_words(source["words"], t0, t1)[1]
    f = frame_at(fit, (w0["s"] + w0["e"]) / 2)
    band = f[1180:1420]
    bright = (band.min(axis=2) > 235).mean()
    assert bright > 0.004
    # Fit on paper: the area above the picture is paper (250,249,246), with the channel name.
    top = f[60:200].reshape(-1, 3).mean(axis=0)
    assert np.allclose(top, (250, 249, 246), atol=3)
    assert (f[220:280].min(axis=2) < 80).any()


def test_preroll_starts_the_picture_inside_the_scene():
    scenes = [{"t0": 10.0, "t1": 20.0}]
    assert preroll_start(10.0, scenes) == 10.2
    assert preroll_start(10.1, scenes) == 10.2
    assert preroll_start(12.0, scenes) == 12.0


def test_a_cut_off_a_pause_or_too_long_is_refused(source, tmp_path):
    app = FakeApp(SECRET)
    app.files["v.mp4"] = source["bytes"]
    t0, t1 = window(source)
    word = source["words"][5]
    data = {"source_id": "s", "look": "recording", "duration": source["duration"], "pauses": source["pauses"], "words": [],
            "file_urls": {"source": "https://app.test/files/v.mp4"},
            "shorts": [{"id": "x", "t0": (word["s"] + word["e"]) / 2, "t1": t1}]}
    req = {"job_id": JOB, "type": "shorts.render", "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    assert body["status"] == "failed" and body["error_code"] == "not_on_pause"


def test_zip_packs_every_short(tmp_path):
    app = FakeApp(SECRET)
    app.files["tools/shorts/a.mp4"] = b"AAAA"
    app.files["tools/shorts/b.mp4"] = b"BBBBBB"
    data = {"source_id": "s", "items": [{"id": "a", "title": "Why did it fail?"}, {"id": "b", "title": "Why did it fail?"}],
            "file_urls": {"s_a": "https://app.test/files/tools/shorts/a.mp4", "s_b": "https://app.test/files/tools/shorts/b.mp4"}}
    body = run(app, data, tmp_path, "shorts.zip")
    z = zipfile.ZipFile(io.BytesIO(app.storage[body["result"]["zip_path"]]))
    assert z.namelist() == ["01 - Why did it fail.mp4", "02 - Why did it fail.mp4"]
    assert z.read("02 - Why did it fail.mp4") == b"BBBBBB"
    assert [f["kind"] for f in body["files"]] == ["shorts_zip"]


def test_follow_curve_matches_ffmpeg_expression():
    keys = [(0.0, 0.2), (5.0, 0.8), (9.0, 0.5)]
    expr = fr.follow_expr(keys)
    for t in (0.0, 4.6, 4.8, 5.0, 5.2, 5.4, 7.0, 8.9, 9.3, 12.0):
        want = fr.centre_at(keys, t)
        got = eval(expr.replace("if(", "_if(").replace("lt(", "_lt("), {"_if": lambda c, a, b: a if c else b, "_lt": lambda a, b: a < b, "t": t})
        assert got == pytest.approx(want, abs=1e-3), t
    assert fr.centre_at(keys, 0) == 0.2 and fr.centre_at(keys, 7) == 0.8 and fr.centre_at(keys, 20) == 0.5


def test_snapshot_stills_for_each_background(source, tmp_path):
    t0, t1 = window(source)
    base = {"t0": t0, "t1": t1, "at": t0 + 1.0, "channel_name": "Handset Graveyard", "words": source["words"], "captions": {"style": BOLD_POP, "options": {"size": "L"}}}
    imgs = []
    for look in ("doodle", "cards", "maps", "recording"):
        im = still_image(source["path"], {**base, "look": look, "framing": "fit"}, tmp_path / look)
        assert im.size == (1080, 1920)
        imgs.append(im)
    imgs.append(still_image(source["path"], {**base, "look": "doodle", "framing": "fill", "focus": 0.0}, tmp_path / "fill"))
    # Each background is what the look asks for (sampled above the picture band).
    for im, want in zip(imgs[:3], (fr.PAPER, fr.CARDS, fr.DARK)):
        px = np.asarray(im)[100:180, 20:120].reshape(-1, 3).mean(axis=0)
        assert np.allclose(px, want, atol=3), (px, want)
    assert check(sheet(imgs, cols=5, tile=(216, 384)), "shorts_backgrounds", tolerance=3.0) <= 3.0
