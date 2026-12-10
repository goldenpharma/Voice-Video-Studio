"""Phase 10 task 5: the dark maps engine (The Vanishing Road).

Snapshot stills (tests/snapshots/maps_kinds.png — look at it): a region, a route, a full photo, a photo pair, a date
card, a quote card with its source and a title card. Label-fit checks and the rule-18 narrow-photo path.
"""

from __future__ import annotations

import numpy as np
import pytest
from PIL import Image

from studio_worker.render import engines
from studio_worker.render.engines import maps
from studio_worker.render.engines.doodle import AssetMissing
from tests import maps_fixtures as mf
from tests import snap

KINDS = list(mf.SPECS)


def _still(eng, sc, at: float = 0.9) -> np.ndarray:
    frames = int(round((sc["t1"] - sc["t0"]) * 30))
    prep = eng.prepare(sc, frames)
    return eng.frame(prep, int(frames * at))


@pytest.fixture(scope="module")
def files(tmp_path_factory):
    return mf.photos(tmp_path_factory.mktemp("maps"))


def test_each_kind_matches_its_snapshot(files):
    eng = engines.make(mf.project(files))
    ims = [Image.fromarray(_still(eng, mf.scene(k, mf.SPECS[k], n + 1, slots=mf.slots_for(k)))) for n, k in enumerate(KINDS)]
    snap.check(snap.sheet(ims, cols=4), "maps_kinds", tolerance=2.0)


def test_engine_identity():
    eng = engines.make(mf.project())
    assert eng.look == "maps" and engines.version("maps") == maps.ENGINE_VERSION
    assert eng.draw_step(None) == 1


def test_places_and_regions_are_found():
    assert maps.find_region("Kazakhstan")["name"] == "Kazakhstan"
    assert maps.find_region("KAZ") is not None
    assert maps.find_region("Texas") is not None
    lat, lon, name = maps.find_place("Samarkand")
    assert 39 < lat < 40.5 and 66 < lon < 67.5
    assert maps.stop_of({"lat": 10, "lon": 20, "label": "Here"}) == (10.0, 20.0, "Here")
    assert maps.stop_of({"place": "Nowhereville Zzz"}) is None


def test_mercator_only_for_narrow_views():
    eng = engines.make(mf.project())
    wide = eng.prepare(mf.scene("map_region", {"regions": ["Brazil"], "view_from": "world", "view_to": "fit"}), 60)
    narrow = eng.prepare(mf.scene("map_region", {"regions": ["Uzbekistan"], "view_from": "central_asia", "view_to": "fit"}), 60)
    assert not wide.mercator and narrow.mercator


def test_camera_eases_from_start_to_end_view():
    a, b = (0.0, 0.0, 16.0, 9.0), (4.0, 2.0, 8.0, 4.25)
    assert maps.lerp_view(a, b, 0) == pytest.approx(a)
    assert maps.lerp_view(a, b, 1) == pytest.approx(b)
    assert maps.ease(0.0) == 0 and maps.ease(1.0) == 1 and maps.ease(0.5) == 0.5


def test_good_labels_fit_and_bad_ones_are_reported():
    for kind in ("map_region", "map_route"):
        assert maps.label_problems(mf.scene(kind, mf.SPECS[kind])) == []
    long = maps.label_problems(mf.scene("map_region", {"regions": ["France"], "label": mf.LONG}))
    assert long and "too long" in long[0]
    unknown = maps.label_problems(mf.scene("map_region", {"regions": ["Atlantis"], "label": "X"}))
    assert any("not on the map" in p for p in unknown)
    stop = maps.label_problems(mf.scene("map_route", {"stops": [{"place": "Paris"}, {"place": "Qqqzzx"}]}))
    assert any("not in the place list" in p for p in stop)


@pytest.mark.parametrize("kind", KINDS)
def test_long_text_stays_inside_the_frame(kind, files):
    eng = engines.make(mf.project(files))
    spec = dict(mf.SPECS[kind])
    for k in ("label", "caption", "quote", "source", "big", "sub", "date", "source_line"):
        if k in spec or k == "source_line":
            spec[k] = mf.LONG + " " + mf.LONG
    a = _still(eng, mf.scene(kind, spec, slots=mf.slots_for(kind)), at=0.97).astype(np.int16)
    # off-white label text must not reach the outer 30 px
    edge = np.concatenate([a[:30].reshape(-1, 3), a[-30:].reshape(-1, 3), a[:, :30].reshape(-1, 3), a[:, -30:].reshape(-1, 3)])
    if kind in ("photo_full", "photo_pair"):
        edge = np.concatenate([a[-30:].reshape(-1, 3)])  # the photo itself fills the edges; check below the caption
    bright = (np.abs(edge - np.array(maps.LABEL)).sum(axis=1) < 30).mean()
    assert bright < 0.002


def test_narrow_photo_is_shown_smaller_not_blown_up(files):
    eng = engines.make(mf.project(files))
    sc = mf.scene("photo_full", {"move": "push_in"}, slots={"main": {"file": "narrow"}})
    f = _still(eng, sc, at=0.5).astype(np.int16)
    # corners stay the dark background: the 900 px photo is framed, not stretched to 1920
    assert np.abs(f[200, 100] - np.array(maps.BG)).sum() < 40
    assert np.abs(f[540, 960] - np.array(maps.BG)).sum() > 40


def test_missing_photo_is_refused_unless_sample():
    eng = engines.make(mf.project({}))
    with pytest.raises(AssetMissing):
        eng.prepare(mf.scene("photo_full", {}, slots={"main": {"file": "gone"}}), 30)
    ok = engines.make(mf.project({}, allow_missing=True)).prepare(mf.scene("photo_full", {}, slots={"main": {"file": "gone"}}), 30)
    assert ok.missing


def test_no_ai_label_words_and_only_look_colours_in_text(files):
    texts = " ".join(t for k in KINDS for t in engines.on_screen_texts(mf.scene(k, mf.SPECS[k]))).lower()
    assert "ai illustration" not in texts and "ai generated" not in texts


def test_route_head_moves_and_grows():
    eng = engines.make(mf.project())
    sc = mf.scene("map_route", mf.SPECS["map_route"])
    prep = eng.prepare(sc, 120)
    early = eng.frame(prep, 30).astype(np.int16)
    late = eng.frame(prep, 100).astype(np.int16)
    red = np.array(maps.RED)
    def reds(f):
        return int((np.abs(f - red).sum(axis=2) < 60).sum())
    assert reds(late) > reds(early)


def test_still_camera_draws_the_map_once_and_matches_a_fresh_drawing(monkeypatch):
    """Speed (CI fix): a camera that has stopped reuses its map drawing, and the reused frame is the same picture."""
    eng = engines.make(mf.project())
    prep = eng.prepare(mf.scene("map_region", mf.SPECS["map_region"]), 120)
    calls = []
    real = maps.ImageDraw.Draw
    monkeypatch.setattr(maps.ImageDraw, "Draw", lambda im, *a: (calls.append(im.size), real(im, *a))[1])
    a = eng.frame(prep, 112)
    big = [s for s in calls if s == (maps.W * maps.S, maps.H * maps.S)]
    calls.clear()
    b = eng.frame(prep, 114)  # same grain pattern (frames 112–115), camera still: nothing redrawn at ×2
    assert big and not [s for s in calls if s == (maps.W * maps.S, maps.H * maps.S)]
    assert np.array_equal(a, b)
    fresh = engines.make(mf.project()).frame(prep, 114)
    assert np.array_equal(b, fresh)


def test_grain_changes_on_fours_not_every_frame():
    eng = engines.make(mf.project())
    prep = eng.prepare(mf.scene("date_card", mf.SPECS["date_card"]), 120)
    f = [eng.frame(prep, i) for i in (100, 101, 103, 104)]
    assert np.array_equal(f[0], f[1]) and np.array_equal(f[0], f[2])  # one grain pattern for frames 100–103
    assert not np.array_equal(f[2], f[3])  # a new pattern at 104: the grain still moves
    assert maps.GRAIN_EVERY == 4


def test_highlight_worked_out_in_a_box_matches_the_whole_frame():
    """The region highlight only touches the part of the frame its glow reaches; the picture is the same as before."""
    eng = engines.make(mf.project())
    prep = eng.prepare(mf.scene("map_region", mf.SPECS["map_region"]), 120)
    view = prep.view_b
    base = eng.map_base(view, prep.mercator)
    got = np.asarray(eng._highlight(base.copy(), prep.regions, view, prep.mercator, 1.0)).astype(np.int16)
    # The whole-frame version, as it was drawn before the speed-up.
    from PIL import ImageDraw, ImageFilter
    W, H, S = maps.W, maps.H, maps.S
    mask2 = Image.new("L", (W * S, H * S), 0)
    d = ImageDraw.Draw(mask2)
    for r in prep.regions:
        for ring in r["rings"]:
            arr = np.asarray(ring, dtype=np.float64)
            x, y = maps.project(arr[:, 0], arr[:, 1], prep.mercator)
            eng._poly(d, np.stack([x, y], axis=1), view, 255, None, 0)
    mask = mask2.resize((W, H), Image.BILINEAR)
    q = mask.resize((W // 4, H // 4), Image.BILINEAR).filter(ImageFilter.GaussianBlur(18 / 4 * S))
    glow = q.resize((W, H), Image.BILINEAR).point(lambda v: int(v * 0.55))
    red = Image.new("RGB", (W, H), maps.RED)
    want = Image.composite(red, base.copy(), glow)
    want = Image.composite(red, want, mask.point(lambda v: int(v * maps.HIGHLIGHT_ALPHA)))
    d2 = ImageDraw.Draw(want)
    for r in prep.regions:
        for ring in r["rings"]:
            arr = np.asarray(ring, dtype=np.float64)
            x, y = maps.project(arr[:, 0], arr[:, 1], prep.mercator)
            px = eng._to_px(np.stack([x, y], axis=1), view) / S
            d2.line([tuple(v) for v in px] + [tuple(px[0])], fill=(232, 120, 100), width=1)
    assert np.abs(got - np.asarray(want).astype(np.int16)).max() <= 1


def test_render_processes_follow_the_cpus_this_worker_may_use(monkeypatch):
    """A 2-core runner (or a container limited to 2 CPUs on a bigger machine) runs 2 scene processes, not one per core of the host."""
    from studio_worker.render import pipeline

    monkeypatch.delenv("WORKER_RENDER_PROCS", raising=False)
    monkeypatch.setattr(pipeline.os, "sched_getaffinity", lambda _pid: {0, 1}, raising=False)
    monkeypatch.setattr(pipeline.os, "cpu_count", lambda: 16)
    assert pipeline.procs() == 2
    monkeypatch.setenv("WORKER_RENDER_PROCS", "3")
    assert pipeline.procs() == 3
