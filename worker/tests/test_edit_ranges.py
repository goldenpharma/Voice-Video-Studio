"""Phase 13 task 3: the keep-range calculator gives the same ranges as the app's copy (shared/edit-vectors.json)."""

import json
from pathlib import Path

import pytest

from studio_worker.edit import build_data
from studio_worker.edit.fillers_data import fillers_for
from studio_worker.edit.ranges import keep_ranges, map_time, mark_fillers, normalise_ranges, retime_plan

VECTORS = json.loads((Path(__file__).resolve().parents[2] / "shared" / "edit-vectors.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", VECTORS["cases"], ids=[c["name"] for c in VECTORS["cases"]])
def test_vectors(case):
    got = keep_ranges(VECTORS["words"], VECTORS["pauses"], VECTORS["duration"], case["state"])
    assert got == case["expect"]


def test_fillers_vectors():
    marked = mark_fillers(VECTORS["fillers"]["words"], fillers_for("en-US"))
    assert [{"i": i, "f": m["f"], "fn": m["fn"]} for i, m in enumerate(marked) if "f" in m] == VECTORS["fillers"]["expect"]
    assert fillers_for("ta") == []


def test_fillers_copy_is_current():
    here = Path(build_data.__file__).with_name("fillers_data.py").read_text(encoding="utf-8")
    assert here == build_data.render_module(), "run: python -m studio_worker.edit.build_data"


def test_segments_cover_the_kept_time_and_map_times():
    case = next(c for c in VECTORS["cases"] if c["name"] == "cut one filler word in the middle")
    segs = case["expect"]["segments"]
    assert sum(g["e"] - g["s"] for g in segs) == pytest.approx(case["expect"]["total"])
    assert map_time(segs, 1.1) is None  # inside the cut "um"
    assert map_time(segs, 2.0) == pytest.approx(2.0 - 0.45)


def test_cuts_land_in_the_pause_and_snap_stays_inside_it():
    words = VECTORS["words"]
    # A snap that always asks for the far end of its window is still kept inside the pause (never into a word).
    got = keep_ranges(words, [], VECTORS["duration"], {"cut": [[1, 1]]}, snap=lambda t, lo, hi: hi)
    a = got["segments"][0]["e"]
    b = got["segments"][1]["s"]
    assert words[0]["e"] <= a <= words[1]["s"]
    assert words[1]["e"] <= b <= words[2]["s"]


def test_ranges_and_retime():
    assert normalise_ranges([[5, 3], [6, 8], [20, 30]], 10) == [[3, 8]]
    assert retime_plan(2.0, 2.4)["mode"] == "stretch"
    assert retime_plan(2.0, 3.0)["mode"] == "hold"
    assert retime_plan(2.0, 1.2)["mode"] == "trim"
