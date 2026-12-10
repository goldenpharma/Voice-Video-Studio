"""Phase 12 task 2: audio.peaks — the editor's waveform file (20 points a second) for a voiceover and a music track."""

from __future__ import annotations

import json

import numpy as np

from studio_worker.common.runner import run_job
from studio_worker.jobs import COMPUTE, REGISTRY
from studio_worker.jobs.peaks import PER_SECOND, peaks_per_second
from studio_worker.voice import audio as va
from tests import render_fixtures as rf
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-cccccccccccc"


def test_twenty_points_a_second_loudest_sample_each():
    x = np.zeros(va.RATE * 2, dtype=np.float32)
    x[va.RATE // 20 * 3 + 5] = -0.8  # bucket 3
    p = peaks_per_second(x)
    assert len(p) == 2 * PER_SECOND
    assert p[3] == 0.8 and max(p[:3] + p[4:]) == 0.0
    assert peaks_per_second(np.zeros(0, dtype=np.float32)) == []


def test_job_makes_voice_and_music_files(tmp_path):
    assert "audio.peaks" in REGISTRY and COMPUTE["audio.peaks"] == "cpu"
    app = FakeApp(SECRET)
    voice = rf.voice(tmp_path / "voice.wav")
    t = np.arange(int(3 * va.RATE)) / va.RATE
    music = va.write_wav(tmp_path / "m.wav", (0.4 * np.sin(2 * np.pi * 330 * t)).astype(np.float32))
    urls = {}
    for key, path in (("voice", voice), ("music", music)):
        store = f"projects/p/in/{key}.wav"
        app.files[store] = open(path, "rb").read()
        urls[key] = f"https://app.test/files/{store}"
    req = {"job_id": JOB, "type": "audio.peaks", "compute": "cpu", "input": {"voiceover_id": "v1", "track_id": "t1", "file_urls": urls}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    assert body["status"] == "done", body
    r = body["result"]
    v = json.loads(app.storage[r["voice_peaks_path"]])
    m = json.loads(app.storage[r["music_peaks_path"]])
    assert v["per_second"] == 20 and len(v["peaks"]) == 20 * 20 and abs(v["duration"] - 20.0) < 0.01
    assert len(m["peaks"]) == 60 and min(m["peaks"]) > 0.35
    # The voice's pauses read as quiet (rule 17's pause bands are drawn over this).
    a, b = rf.PAUSES[0]
    assert max(v["peaks"][int(a * 20) + 1 : int(b * 20) - 1]) < 0.01
    assert {f["kind"] for f in body["files"]} == {"voice_peaks", "music_peaks"}
