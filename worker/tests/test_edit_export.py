"""Phase 13 task 4: edit.export cuts the recording on the frame grid, joins the sound with short crossfades, masters it
to −14 LUFS / −1.5 dBTP (rule 16) and keeps picture and sound within 50 ms."""

import subprocess

import numpy as np
import pytest

from studio_worker.common.runner import run_job
from studio_worker.edit.ranges import keep_ranges
from studio_worker.jobs.edit import audio_span, join_with_crossfades, loudness_ok, out_size, plan_pieces
from studio_worker.render import audio as raudio
from studio_worker.render.encode import durations, frame_count
from tests import audio_fixtures as fx
from tests.edit_fixtures import recording
from tests.fake_app import FakeApp

SECRET = "c4" * 32
JOB = "11111111-2222-4333-8444-cccccccccccc"
FPS = 30


def req(data):
    return {"job_id": JOB, "type": "edit.export", "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}


def timed_words(sentences, pause, lead=0.2):
    """The words and their times exactly as tests/audio_fixtures.speech lays the beeps out."""
    words, pauses, pos = [], [], lead
    for si, s in enumerate(sentences):
        if si > 0:
            pauses.append({"i": len(words) - 1, "s": round(words[-1]["e"] + fx.GAP, 3), "e": round(pos + pause, 3)})
            pos += pause
        for w in s.split():
            words.append({"w": w, "s": round(pos, 3), "e": round(pos + fx.WORD, 3)})
            pos += fx.WORD + fx.GAP
    return words, pauses


SENTENCES = ["So um this one works well.", "Then uh it you know ends here.", "The last line stays in."]


@pytest.fixture
def made(tmp_path):
    samples, spoken, _ = fx.speech(SENTENCES, pause=1.6)
    words, pauses = timed_words(SENTENCES, 1.6)
    assert [w["w"] for w in words] == spoken
    rec = recording(tmp_path, samples)
    app = FakeApp(SECRET)
    app.files["tools/edit/rec.mp4"] = rec.read_bytes()
    return app, samples, words, pauses


def run(app, tmp_path, words, pauses, state, duration, **extra):
    data = {"edit_id": "e1", "export_id": "x1", "words": words, "pauses": pauses, "state": state, "duration": duration,
            "file_urls": {"source": "https://app.test/files/tools/edit/rec.mp4"}, **extra}
    body = run_job(req(data), SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "w")
    assert body["status"] == "done", body
    return body


def test_export_length_loudness_and_sync(made, tmp_path):
    app, samples, words, pauses = made
    duration = len(samples) / fx.RATE
    state = {"cut": [[1, 1], [7, 7], [9, 10]], "short": {str(pauses[0]["i"]): 0.4}, "revoices": []}
    body = run(app, tmp_path, words, pauses, state, duration)
    r = body["result"]
    k = keep_ranges(words, pauses, duration, state)
    # Exported length = the sum of the keep ranges, within one frame per range (each range lands on the frame grid).
    assert abs(r["total"] - k["total"]) <= 1 / FPS * len(k["segments"])
    out = tmp_path / "out.mp4"
    out.write_bytes(app.storage[r["video_path"]])
    v, a = durations(out)
    assert abs(v - a) <= 0.05
    assert frame_count(out) == r["frames"]
    assert v == pytest.approx(k["total"], abs=1 / FPS * len(k["segments"]))
    # Rule 16 on the exported file.
    assert r["lufs"] == pytest.approx(-14, abs=1.0)
    assert r["true_peak_db"] <= -1.4
    assert r["cuts"] == k["cuts"] == 4
    assert all(c["ok"] for c in r["auto_checks"])
    kinds = sorted(f["kind"] for f in body["files"])
    assert kinds == ["edit_srt", "edit_video"]
    # Phase 14: words and pauses on the edited clock come back for Shorts; every pause sits between two words.
    assert [w["w"] for w in r["words"]][:3] == ["So", "this", "one"]
    assert r["pauses"] and all(b > a for a, b in r["pauses"])
    for a, b in r["pauses"]:
        assert not any(w["s"] < b - 0.01 and w["e"] > a + 0.01 for w in r["words"]), (a, b)
    srt = app.storage[r["srt_path"]].decode()
    assert "um" not in srt.split() and "uh" not in srt.split() and "works" in srt and "you" not in srt.split()


def test_cut_points_have_no_click(made, tmp_path):
    """Sample-to-sample jumps at every join stay as small as inside the untouched sound (no click)."""
    app, samples, words, pauses = made
    duration = len(samples) / fx.RATE
    state = {"cut": [[1, 1], [7, 7], [9, 10]], "short": {}, "revoices": []}
    r = run(app, tmp_path, words, pauses, state, duration)["result"]
    out = tmp_path / "out.mp4"
    out.write_bytes(app.storage[r["video_path"]])
    y = raudio.load(out)
    base = float(np.max(np.abs(np.diff(y[: int(0.6 * fx.RATE)]))))  # a stretch of untouched speech
    base = max(base, float(np.percentile(np.abs(np.diff(y)), 99.9)))
    for t in r["joins"]:
        c = int(t * fx.RATE)
        jump = float(np.max(np.abs(np.diff(y[max(0, c - 480) : c + 480]))))
        assert jump <= base * 1.25 + 1e-4, (t, jump, base)


def test_crossfade_keeps_the_length_and_blends():
    rate = 48000
    a = {"core": np.ones(4800, dtype=np.float32), "pre": np.ones(240, dtype=np.float32), "post": np.ones(240, dtype=np.float32)}
    b = {"core": -np.ones(4800, dtype=np.float32), "pre": -np.ones(240, dtype=np.float32), "post": -np.ones(240, dtype=np.float32)}
    y = join_with_crossfades([a, b], rate)
    assert len(y) == 9600
    j = 4800
    assert np.all(np.abs(np.diff(y[j - 300 : j + 300])) <= 2 / 479 + 1e-5)  # 1 to -1 over the 480-sample (10 ms) ramp
    assert y[0] == 1 and y[-1] == -1


def test_revoice_piece_is_held_or_stretched_to_the_new_length():
    segs = [{"kind": "src", "s": 0.0, "e": 1.0, "o": 0.0}, {"kind": "revoice", "id": "r1", "s": 1.0, "e": 2.0, "d": 1.1, "o": 1.0},
            {"kind": "revoice", "id": "r2", "s": 2.0, "e": 3.0, "d": 2.0, "o": 2.1}]
    p = plan_pieces(segs, 30)
    assert [x["mode"] for x in p] == ["copy", "stretch", "hold"]
    assert [x["n"] for x in p] == [30, 33, 60]


def test_out_size_caps_at_1080p():
    assert out_size(3840, 2160) == (1920, 1080)
    assert out_size(1280, 720) == (1280, 720)
    assert out_size(1080, 1920) == (606, 1080)


def test_revoiced_line_replaces_the_sentence(made, tmp_path):
    app, samples, words, pauses = made
    duration = len(samples) / fx.RATE
    new = np.concatenate([fx.word(3), fx.silence(0.06), fx.word(4)])
    wav = raudio.write_float_wav(tmp_path / "rv.wav", new)
    app.files["tools/edit/rv.wav"] = wav.read_bytes()
    d = round(len(new) / fx.RATE, 3)
    first = len(SENTENCES[0].split())
    last = first + len(SENTENCES[1].split()) - 1
    rv = {"id": "r1", "from": first, "to": last, "d": d, "words": [{"w": "New", "s": 0.0, "e": 0.24}, {"w": "line", "s": 0.3, "e": 0.54}]}
    state = {"cut": [], "short": {}, "revoices": [rv]}
    body = run(app, tmp_path, words, pauses, state, duration, file_urls={"source": "https://app.test/files/tools/edit/rec.mp4", "rv_r1": "https://app.test/files/tools/edit/rv.wav"})
    r = body["result"]
    k = keep_ranges(words, pauses, duration, state)
    assert abs(r["total"] - k["total"]) <= 3 / FPS
    srt = app.storage[r["srt_path"]].decode()
    assert "New line" in srt and "Then" not in srt
    out = tmp_path / "out.mp4"
    out.write_bytes(app.storage[r["video_path"]])
    v, a = durations(out)
    assert abs(v - a) <= 0.05


def test_burned_captions_change_the_picture(made, tmp_path):
    app, samples, words, pauses = made
    duration = len(samples) / fx.RATE
    plain = run(app, tmp_path, words, pauses, {"cut": [], "short": {}, "revoices": []}, duration)["result"]
    burnt = run(app, tmp_path, words, pauses, {"cut": [], "short": {}, "revoices": []}, duration, captions={"burn": True, "style": {}, "options": {}})["result"]

    def frame(path_key, at):
        f = tmp_path / f"frame_{path_key.replace('/', '_')}"
        f.write_bytes(app.storage[path_key])
        raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{at}", "-i", str(f), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
        return np.frombuffer(raw, dtype=np.uint8).astype(np.int16)

    t = words[2]["s"] + 0.1
    diff = np.abs(frame(plain["video_path"], t) - frame(burnt["video_path"], t))
    assert float(diff.mean()) > 1.0


def test_cut_in_a_gap_shorter_than_a_frame_keeps_the_sound_inside_the_gap():
    """Rule 17: a 20 ms gap between two words (shorter than a 33 ms frame). The sound is cut exactly at the snapped point
    inside the gap — never moved to the frame grid, which here would land 3 ms into the next word."""
    words = [{"w": "One", "s": 0.2, "e": 0.51}, {"w": "two", "s": 0.53, "e": 0.8}, {"w": "three.", "s": 1.5, "e": 1.8}]
    k = keep_ranges(words, [{"i": 1, "s": 0.8, "e": 1.5}], 2.2, {"cut": [[1, 1]]})
    pieces = plan_pieces(k["segments"], FPS)
    a, n = audio_span(pieces[0], 48000)
    end = (a + n) / 48000
    assert 0.51 <= end <= 0.53, end
    assert round(round(0.52 * FPS) / FPS, 3) > 0.53  # what rounding to the frame grid would have done
    b, _ = audio_span(pieces[1], 48000)
    assert 0.8 <= b / 48000 <= 1.5
    # Picture follows within half a frame at the join, and the film length is the sum of the pieces within a frame.
    assert abs(pieces[0]["n"] / FPS - n / 48000) <= 0.5 / FPS
    assert abs(sum(p["n"] for p in pieces) / FPS - k["total"]) <= 1 / FPS


def test_loudness_check_uses_the_rule_16_peak():
    assert loudness_ok(-14.0, -1.5)
    assert loudness_ok(-14.2, -1.41)
    assert not loudness_ok(-14.0, -1.2)  # -1.0 used to pass; rule 16 is -1.5 dBTP
    assert not loudness_ok(-16.0, -3.0)
    assert not loudness_ok(None, -3.0)
