"""Phase 9 task 2: frame maths on the whole timeline."""

import random

from studio_worker.render import timeline as tl


def test_drift_under_0_03_s_over_300_scenes_and_total_frames_match():
    rng = random.Random(9)
    starts = [0.0]
    for _ in range(299):
        starts.append(starts[-1] + rng.uniform(1.5, 6.0) + rng.random() * 0.0333)
    duration = starts[-1] + 3.217
    sp = tl.spans(starts, duration)
    assert len(sp) == 300
    assert sum(s.frames for s in sp) == round(duration * 30) == tl.total_frames(duration)
    assert tl.max_drift(starts, duration) < 0.03
    # Contiguous: each span begins where the previous ended.
    assert all(a.f1 == b.f0 for a, b in zip(sp, sp[1:]))
    # Every cut lands within half a frame of its planned time, however many scenes come before it.
    assert all(abs(s.f0 / 30 - starts[s.index]) <= 1 / 60 + 1e-9 for s in sp)


def test_first_scene_starts_at_frame_zero_and_last_ends_at_audio_end():
    sp = tl.spans([0.4, 3.0, 7.51], 10.0)
    assert sp[0].f0 == 0 and sp[-1].f1 == 300
    assert [s.f0 for s in sp] == [0, 90, 225]


def test_sample_ends_on_the_pause_nearest_2_05_between_1_50_and_2_15():
    pauses = [[100.0, 100.5], [118.2, 118.8], [126.0, 126.6], [140.0, 141.0]]
    starts = [0, 50, 100.4, 118.6, 126.3, 140.5]
    assert tl.sample_end(pauses, starts, 600) == 126.3
    assert tl.sample_end([[160, 161]], [0, 160.5], 600) == 125.0  # no pause in range
    assert tl.sample_end([[124.0, 124.4]], [0, 60], 600) == 124.2  # a pause middle when no scene starts there
    assert tl.sample_end([], [0], 95.0) == 95.0  # a short film is sampled whole


def test_cut_at_shortens_the_scene_across_the_end():
    sp = tl.spans([0, 2, 4], 6)
    cut = tl.cut_at(sp, 100)
    assert [(s.f0, s.f1) for s in cut] == [(0, 60), (60, 100)]


def test_chapter_at():
    ch = [{"no": 1, "title": "A", "t0": 0}, {"no": 2, "title": "B", "t0": 30}]
    assert tl.chapter_at(ch, 29.9)["no"] == 1
    assert tl.chapter_at(ch, 30)["no"] == 2
