"""Scene plan checks (Phase 7): same codes as the web for the shared vectors."""

import json
from pathlib import Path

import pytest

from studio_worker.scenes.content import product_terms
from studio_worker.scenes.validate import on_pause, spelling_problems, validate_plan

V = json.loads((Path(__file__).resolve().parents[2] / "shared" / "scene-validate-vectors.json").read_text(encoding="utf-8"))
CTX = {**V["context"], "products": product_terms(V["context"]["brand_terms"], V["context"]["script"])}


@pytest.mark.parametrize("case", V["cases"], ids=[c["name"] for c in V["cases"]])
def test_vector(case):
    codes = sorted(i["code"] for i in validate_plan(case["scenes"], CTX))
    assert codes == sorted(case["codes"])


def test_pause_tolerance_and_spelling():
    assert on_pause(0, []) and on_pause(4.34, [[3.9, 4.3]]) and not on_pause(4.4, [[3.9, 4.3]])
    assert spelling_problems(["The iden network"], "iDEN network", ["iDEN"]) == ["iden → iDEN"]
    assert spelling_problems(["IDEN"], "", ["iDEN"]) == []
