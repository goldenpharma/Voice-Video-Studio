import json
from pathlib import Path

from studio_worker.llm.content_rules import find_hits, hits_by_line, rules_sentence
from studio_worker.llm.content_rules_data import ALLOW, CATEGORIES

ROOT = Path(__file__).resolve().parents[2]


def test_python_copy_matches_shared_json():
    shared = json.loads((ROOT / "shared" / "content-rules.json").read_text(encoding="utf-8"))
    assert CATEGORIES == shared["categories"]
    assert ALLOW == shared["allow"]


def test_whole_word_case_insensitive_with_allow_list():
    assert [h["label"] for h in find_hits("The CASINO and a beer.")] == ["gambling", "alcohol"]
    assert find_hits("The alphabet and Pokemon.") == []
    assert find_hits("Use a spirit level and a Magic Mouse.") == []
    assert [h["term"] for h in find_hits("Magic Mouse is not magic.")] == ["magic"]
    assert len(find_hits("A fortune-telling booth")) == 1


def test_lines_and_prompt_sentence():
    assert hits_by_line("ok\nA tarot card.") == [{"line": "A tarot card.", "line_index": 1, "labels": ["magic or fortune telling"]}]
    s = rules_sentence()
    assert "gambling" in s and "riba" in s
