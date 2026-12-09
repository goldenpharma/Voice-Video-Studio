"""research.transcripts (paste fallback) and research.similarity (copied line, 6-word run)."""

from typing import Any

import pytest

from studio_worker.common.errors import JobError
from studio_worker.jobs import research
from studio_worker.llm.similarity import compare, sentences, words


class Ctx:
    def __init__(self) -> None:
        self.messages: list[str] = []

    def progress(self, percent: float, message: str, force: bool = False, detail: Any = None) -> None:
        self.messages.append(message)


COMPETITOR = {
    "video_id": "vid00000001",
    "title": "Every FAILED Phone",
    "text": (
        "Nokia thought gamers would carry one device for everything. "
        "The N-Gage launched in October two thousand three with a price of three hundred dollars. "
        "Reviewers called it the taco phone because you held it sideways to talk."
    ),
}


def test_a_copied_line_is_flagged_with_both_lines_side_by_side():
    script = "# The launch\nThe N-Gage launched in October two thousand three with a price of three hundred dollars.\nIt was a bold idea."
    rows = compare(script, [COMPETITOR])
    assert len(rows) == 1
    r = rows[0]
    assert r["line"].startswith("The N-Gage launched")
    assert r["competitor_line"].startswith("The N-Gage launched")
    assert r["percent"] == 100 and r["video_id"] == "vid00000001"


def test_a_shared_run_of_six_words_is_flagged_even_when_the_rest_differs():
    script = "Fans soon joked that you held it sideways to talk, which made every call look strange to anyone nearby on the street."
    rows = compare(script, [COMPETITOR])
    assert len(rows) == 1
    assert rows[0]["run"] >= 6
    assert rows[0]["percent"] < 72


def test_lines_in_new_words_pass():
    script = "Nokia hoped one gadget could replace a console. It cost a lot and sold slowly."
    assert compare(script, [COMPETITOR]) == []


def test_five_shared_words_are_not_enough():
    script = "Critics said you held it sideways while chatting with friends at the mall all week long."
    rows = compare(script, [COMPETITOR])
    assert rows == []


def test_sentences_skip_headings_and_words_are_normalised():
    assert sentences("# Chapter\nOne. Two words here.\nChapter 3: Title") == ["One.", "Two words here."]
    assert words("Nokia’s N-Gage, 2003!") == ["nokias", "n", "gage", "2003"]


def test_similarity_job():
    out = research.similarity(Ctx(), {"script": "The N-Gage launched in October two thousand three with a price of three hundred dollars.", "transcripts": [COMPETITOR]})
    assert out["too_close"] == 1 and out["compared"] == 1
    assert research.similarity(Ctx(), {"script": "", "transcripts": []})["too_close"] == 0


@pytest.fixture
def fetcher():
    def fake(video_id: str) -> str:
        if video_id == "nocaptions1":
            raise RuntimeError("TranscriptsDisabled")
        return "[Music] Welcome back. " + COMPETITOR["text"]

    research.FETCHER = fake
    yield
    research.FETCHER = None


def test_transcripts_fetch_each_video_and_ask_for_a_paste_when_one_fails(fetcher):
    ctx = Ctx()
    out = research.transcripts(ctx, {"videos": [{"id": "vid00000001"}, {"id": "nocaptions1"}]})
    first, second = out["transcripts"]
    assert first["status"] == "ok" and "[Music]" not in first["text"] and first["text"].startswith("Welcome back.")
    assert second == {"id": "nocaptions1", "status": "paste_needed", "text": ""}
    assert out["summary"] == "Fetched 1 of 2 transcripts."
    assert ctx.messages == ["Fetching transcript 1 of 2", "Fetching transcript 2 of 2"]


def test_transcripts_refuse_bad_ids():
    with pytest.raises(JobError):
        research.transcripts(Ctx(), {"videos": [{"id": "../etc"}]})
