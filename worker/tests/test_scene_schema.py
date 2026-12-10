"""Scene data format (Phase 7): the worker reads the same shared files as the web and agrees on every fixture."""

import json
from pathlib import Path

import pytest

from studio_worker.scenes import build_data
from studio_worker.scenes.schema import kinds_for, scene_seconds, validate_spec

SHARED = Path(__file__).resolve().parents[2] / "shared"
CASES = json.loads((SHARED / "scene-schema" / "fixtures.json").read_text(encoding="utf-8"))["cases"]


def test_python_copy_matches_the_shared_files():
    here = Path(build_data.__file__).with_name("schema_data.py").read_text(encoding="utf-8")
    assert here == build_data.render_module(), "run: python -m studio_worker.scenes.build_data"


@pytest.mark.parametrize("case", CASES, ids=[f"{c['look']}-{c['kind']}-{'ok' if c['valid'] else 'bad'}-{i}" for i, c in enumerate(CASES)])
def test_fixture(case):
    why = validate_spec(case["look"], case["kind"], case["spec"])
    assert (why is None) == case["valid"], why


def test_every_kind_has_a_valid_and_an_invalid_fixture():
    for look in ("doodle", "cards", "maps", "painted"):
        own = set(kinds_for(look)) - {"ai_picture", "ai_clip", "recording"}
        for kind in own:
            got = {c["valid"] for c in CASES if c["kind"] == kind}
            assert got == {True, False} or kind in {"photo_full", "text_card", "title_card", "photo_pair"}, kind
    for kind in ("ai_picture", "ai_clip", "recording"):
        assert {c["valid"] for c in CASES if c["kind"] == kind} == {True, False}


def test_scene_lengths_per_look():
    assert scene_seconds("doodle") == {"min": 1.5, "max": 6}
    assert scene_seconds("cards") == {"min": 3, "max": 12}
