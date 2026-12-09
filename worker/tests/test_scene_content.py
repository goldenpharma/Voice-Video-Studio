"""Content check v2 (Phase 7): same answers as the web for the shared vectors. People, faces, animals always pass."""

import json
from pathlib import Path

import pytest

from studio_worker.scenes.content import check_content, product_terms

V = json.loads((Path(__file__).resolve().parents[2] / "shared" / "content-check-vectors.json").read_text(encoding="utf-8"))
TERMS = product_terms(V["brand_terms"], V["script"])


@pytest.mark.parametrize("case", V["cases"], ids=[c["text"][:30] + ("-ai" if c["ai"] else "") for c in V["cases"]])
def test_vector(case):
    got = check_content(case["text"], ai=case["ai"], products=TERMS)
    assert got["blocked"] == case["blocked"]
    assert got["labels"] == case["labels"]
    assert got["products"] == case["products"]


def test_people_and_animals_are_never_checked():
    for text in ("a man and his dog", "a woman's face in close-up", "a herd of elephants", "children playing football"):
        assert check_content(text, ai=True, products=TERMS)["blocked"] is False
