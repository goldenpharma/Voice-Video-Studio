"""22/12/2026 fixes for the stuck voiceover check: reading uploads from the file, and a limit on whole downloads."""

import subprocess

import httpx
import numpy as np
import pytest

from studio_worker.common.client import AppClient
from studio_worker.common.errors import JobError
from studio_worker.jobs.scenes import cut_points
from studio_worker.voice import audio


def _mp3(path, seconds=3.0):
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency=300:duration={seconds}",
         "-metadata", "title=Voiceover 15-12-2026", "-id3v2_version", "3", "-ac", "2", "-ar", "44100", "-b:a", "192k", str(path)],
        check=True, stdin=subprocess.DEVNULL,
    )
    return path


def test_an_uploaded_mp3_is_read_from_the_file_with_its_tags(tmp_path):
    src = _mp3(tmp_path / "voiceover-15-12-2026 (1).mp3")
    samples = audio.decode_file(src)
    assert samples.dtype == np.float32
    assert abs(len(samples) / audio.RATE - 3.0) < 0.1
    assert not list(tmp_path.glob("*.f32"))  # the samples file is cleaned up


def test_an_unreadable_file_still_fails_plainly(tmp_path):
    bad = tmp_path / "voiceover.mp3"
    bad.write_bytes(b"not audio at all" * 100)
    with pytest.raises(JobError) as e:
        audio.decode_file(bad)
    assert e.value.code == "bad_audio"


def test_a_download_that_runs_past_its_limit_stops_with_a_reason(tmp_path):
    ticks = iter(range(10_000))

    def clock():
        return next(ticks) * 200.0  # every read takes 200 seconds: a connection that trickles

    def slow(request):
        return httpx.Response(200, content=(b"x" * 1000 for _ in range(20)))

    client = AppClient("https://app.test/api/worker", b"k" * 32, "job", http=httpx.Client(transport=httpx.MockTransport(slow)), clock=clock)
    with pytest.raises(JobError) as e:
        client.get_file("https://storage.test/voiceover.mp3", tmp_path / "v.mp3", max_seconds=600)
    assert e.value.code == "network" and "10 minutes" in e.value.detail


def test_scene_cuts_leave_out_sentence_starts_that_are_not_in_a_pause():
    """The plan check refuses a scene that does not start on a pause, so Claude is only offered starts that are."""
    chapter = {
        "t0": 0.0,
        "t1": 20.0,
        "sentences": [
            {"t0": 0.0, "in_pause": True},
            {"t0": 4.2, "in_pause": False},
            {"t0": 9.0, "in_pause": True},
            {"t0": 14.0},  # older alignments have no flag: still offered
        ],
    }
    cuts = cut_points(chapter, [[8.6, 9.1]])
    assert 4.2 not in cuts
    assert 9.0 in cuts and 14.0 in cuts and 0.0 in cuts
