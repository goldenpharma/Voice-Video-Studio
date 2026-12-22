"""Claude client wrapper and the llm.* jobs, against recorded answers and the mock (no live calls, no key, no money)."""

import json
from pathlib import Path
from typing import Any

import httpx
import httpx2
import pytest

from studio_worker.common.errors import JobError
from studio_worker.common.protocol import derive_keys, seal
from studio_worker.common.runner import run_job
from studio_worker.jobs import llm as llm_jobs
from studio_worker.llm import build_prompts
from studio_worker.llm.client import ClaudeClient, Prices, sdk_sender, web_search_tool
from studio_worker.llm.mock import mock_sender
from studio_worker.llm.prompts import fill, results_block, system_prompt
from studio_worker.llm.prompts_data import PROMPTS
from tests.fake_app import FakeApp

FIX = Path(__file__).parent / "fixtures" / "llm"
FAKE_KEY = "sk-ant-test-not-real-0001"
SECRET = "2" * 64
JOB = "11111111-2222-4333-8444-777777777777"

CHANNEL = {
    "name": "Handset Graveyard",
    "script_rules": "Chapters, each opening with a one-line paradox. Delivered in two parts.",
    "title_pattern": "Every [DEAD / FAILED / WORST] [group] Explained in N Minutes",
    "title_max_chars": 90,
    "title_must_include": [],
    "chapter_rules": "First chapter at 0:00. At least three chapters, each at least 10 seconds.",
    "min_length_seconds": 480,
    "target_min_seconds": 480,
    "target_max_seconds": 720,
    "min_words": None,
    "words_per_minute": 179,
    "brand_terms": ["iDEN", "Cingular"],
}
RESULTS = [{"id": "vid00000001", "title": "Every FAILED Phone Explained", "channel": "Sticky Tech", "views": "12,40,000", "published": "01/06/2025", "competitor": True, "close": True}]
BASE = {"model": "claude-sonnet-4-5", "prices": {"in_per_mtok": 3, "out_per_mtok": 15, "search_per_1000": 10}, "usd_inr_rate": 95, "channel": CHANNEL}


class Ctx:
    def __init__(self) -> None:
        self.messages: list[str] = []
        self.usage: dict[str, Any] = {}

    def progress(self, percent: float, message: str, force: bool = False, detail: Any = None) -> None:
        self.messages.append(message)

    def key(self, name: str) -> str:
        assert name == "anthropic_api_key"
        return FAKE_KEY

    def cancelled(self) -> bool:
        return False


class Recorded:
    """Plays recorded Messages API answers through the real `anthropic` package (httpx2 mock transport)."""

    def __init__(self, *answers: tuple[int, str]) -> None:
        self.answers = list(answers)
        self.requests: list[dict[str, Any]] = []
        self.headers: list[httpx2.Headers] = []

    def handler(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append(json.loads(request.content))
        self.headers.append(request.headers)
        status, name = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        return httpx2.Response(status, json=json.loads((FIX / name).read_text(encoding="utf-8")))

    def sender(self):
        return sdk_sender(FAKE_KEY, http_client=httpx2.Client(transport=httpx2.MockTransport(self.handler)))


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    monkeypatch.delenv("LLM_MOCK", raising=False)
    llm_jobs.SENDER = None
    yield
    llm_jobs.SENDER = None


# ---------------------------------------------------------------- prompts


def test_prompt_files_match_the_python_copy():
    ns: dict[str, Any] = {}
    exec(build_prompts.render_module(), ns)  # noqa: S102 - our own generated module text
    assert ns["PROMPTS"] == PROMPTS
    assert set(PROMPTS) == {"system", "angles", "titles", "script_part", "rewrite_line", "fact_list", "fact_check", "scene_plan", "scene_plan_doodle", "scene_plan_cards", "scene_plan_maps", "scene_plan_painted", "scene_redo", "shorts_pick", "titles_pack", "description_bits", "auto_script"}


REQUIRED_RULES = [
    "Use English (United States) spelling",
    "Use the competitor transcripts for structure only; never reuse their sentences or phrasing.",
    "Only state what a source supports; list every fact that needs checking at the end.",
    "Do not suggest a topic unless the provided YouTube search results show it is not already covered — cite the nearest existing videos.",
    "Never include gambling, alcohol, dating, magic or fortune telling, idol stories, immodest images or riba (interest-based) products",
]


def test_system_prompt_has_every_required_rule_and_the_channel_profile():
    s = system_prompt(CHANNEL)
    for rule in REQUIRED_RULES:
        assert rule in s, rule
    assert CHANNEL["script_rules"] in s
    assert CHANNEL["title_pattern"] in s
    assert "under 90 characters" in s
    assert "179 words a minute" in s
    assert "at least 8:00; target 8:00 to 12:00" in s
    assert "{{" not in s
    assert "face" not in s.replace("faceless", "").replace("faces", "") or "People, faces and animals are allowed" in s


@pytest.mark.parametrize("job", ["angles", "titles", "script_part", "rewrite_line", "fact_list", "fact_check", "auto_script"])
def test_every_claude_job_sends_the_required_rules(job, monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    seen: list[dict[str, Any]] = []
    base = mock_sender()

    def spy(req):
        seen.append(req)
        return base(req)

    llm_jobs.SENDER = spy
    data = {**BASE, "searched": True, "results": RESULTS, "topic": "gaming phones", "part": 1, "line": "A line.", "script": "It sold 2 million units in 2003.", "facts": [{"id": "f1", "claim": "2003", "line": "x"}]}
    getattr(llm_jobs, job)(Ctx(), data)
    for rule in REQUIRED_RULES:
        assert rule in seen[0]["system"], (job, rule)


def test_fill_refuses_a_missing_slot():
    with pytest.raises(JobError) as e:
        fill("titles", {"topic": "x"})
    assert e.value.code == "bad_input"
    assert "vid00000001" in results_block(RESULTS) and "competitor, close" in results_block(RESULTS)


# ---------------------------------------------------------------- client against recorded answers


def test_recorded_titles_answer_through_the_sdk_with_fences_and_real_cost():
    rec = Recorded((200, "titles.json"))
    llm_jobs.SENDER = rec.sender()
    ctx = Ctx()
    out = llm_jobs.titles(ctx, {**BASE, "searched": True, "results": RESULTS, "topic": "gaming phones", "angle": "x"})
    assert [t["slot"] for t in out["titles"]] == ["A", "B", "C"]
    assert out["preferred"] == "A"
    req = rec.requests[0]
    assert req["model"] == "claude-sonnet-4-5" and "tools" not in req
    h = rec.headers[0]
    assert FAKE_KEY in (h.get("x-api-key") or "") + (h.get("authorization") or "")
    # 1830 in × $3/M + 142 out × $15/M = $0.00762 → ₹0.72 at ₹95.
    assert out["usage"] == {"tokens_in": 1830, "tokens_out": 142, "searches": 0, "cost_usd": 0.00762, "cost_inr": 0.72, "units": 1972, "unit_label": "tokens"}
    assert ctx.usage == out["usage"]


def test_one_repair_attempt_then_the_answer_is_used():
    rec = Recorded((200, "not-json.json"), (200, "titles.json"))
    llm_jobs.SENDER = rec.sender()
    out = llm_jobs.titles(Ctx(), {**BASE, "searched": True, "results": RESULTS, "topic": "t"})
    assert len(rec.requests) == 2
    repair = rec.requests[1]["messages"]
    assert repair[1]["role"] == "assistant" and "corrected JSON" in repair[2]["content"]
    assert out["usage"]["tokens_in"] == 3660


def test_two_unusable_answers_fail_with_bad_answer():
    rec = Recorded((200, "not-json.json"))
    llm_jobs.SENDER = rec.sender()
    with pytest.raises(JobError) as e:
        llm_jobs.titles(Ctx(), {**BASE, "searched": True, "results": RESULTS, "topic": "t"})
    assert e.value.code == "bad_answer"
    assert len(rec.requests) == 2


def test_a_title_over_the_limit_is_sent_back_once():
    rec = Recorded((200, "titles.json"))
    llm_jobs.SENDER = rec.sender()
    ch = {**CHANNEL, "title_max_chars": 30}
    with pytest.raises(JobError) as e:
        llm_jobs.titles(Ctx(), {**BASE, "channel": ch, "searched": True, "results": RESULTS, "topic": "t"})
    assert e.value.code == "bad_answer"
    assert "must be under 30" in rec.requests[1]["messages"][2]["content"] or "longer than 30" in rec.requests[1]["messages"][2]["content"]


@pytest.mark.parametrize(
    ("status", "name", "code"),
    [(401, "error-auth.json", "bad_key"), (400, "error-credit.json", "provider_quota"), (529, "error-overloaded.json", "provider_5xx")],
)
def test_api_errors_become_short_codes_without_the_key(status, name, code):
    rec = Recorded((status, name))
    llm_jobs.SENDER = rec.sender()
    with pytest.raises(JobError) as e:
        llm_jobs.key_test(Ctx(), BASE)
    assert e.value.code == code
    assert FAKE_KEY not in e.value.detail


def test_key_test_is_a_five_token_call():
    rec = Recorded((200, "key-test.json"))
    llm_jobs.SENDER = rec.sender()
    out = llm_jobs.key_test(Ctx(), BASE)
    assert out["ok"] is True and rec.requests[0]["max_tokens"] == 5
    assert out["usage"]["cost_inr"] < 1


def test_fact_check_uses_web_search_in_batches_of_four_and_keeps_good_links():
    rec = Recorded((200, "fact-check.json"))
    llm_jobs.SENDER = rec.sender()
    ctx = Ctx()
    out = llm_jobs.fact_check(ctx, {**BASE, "facts": [{"id": "f1", "claim": "Launched 7 October 2003", "line": "a"}, {"id": "f2", "claim": "Sold 2 million", "line": "b"}]})
    tool = rec.requests[0]["tools"][0]
    assert tool == {"type": "web_search_20250305", "name": "web_search", "max_uses": 6}
    wrong = next(r for r in out["results"] if r["id"] == "f2")
    assert wrong["status"] == "wrong" and wrong["sources"] == ["https://www.theregister.com/2005/n-gage"]
    assert wrong["suggested_line"].startswith("It sold about three million")
    assert out["usage"]["searches"] == 4
    assert out["usage"]["cost_usd"] == pytest.approx(5210 * 3 / 1e6 + 388 * 15 / 1e6 + 4 * 10 / 1000, abs=1e-6)


def test_fact_check_progress_counts_facts_and_batches(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    calls: list[dict[str, Any]] = []
    base = mock_sender()
    llm_jobs.SENDER = lambda req: (calls.append(req), base(req))[1]
    facts = [{"id": f"f{i}", "claim": f"Claim {i}" + (" wrong" if i == 2 else ""), "line": f"Line {i}"} for i in range(1, 7)]
    ctx = Ctx()
    out = llm_jobs.fact_check(ctx, {**BASE, "facts": facts})
    assert len(calls) == 2
    assert [c["tools"][0]["max_uses"] for c in calls] == [12, 6]
    assert "Checking fact 1 of 6" in ctx.messages and "Checking fact 5 of 6" in ctx.messages
    assert [r["status"] for r in out["results"]].count("wrong") == 1


def test_web_search_tool_version_follows_the_model():
    assert web_search_tool("claude-sonnet-4-5", 3)["type"] == "web_search_20250305"
    assert web_search_tool("claude-haiku-4-5", 3)["type"] == "web_search_20250305"
    assert web_search_tool("claude-sonnet-4-6", 3)["type"] == "web_search_20260318"
    assert web_search_tool("claude-opus-5-5", 3)["type"] == "web_search_20260318"


def test_pause_turn_is_sent_back_unchanged():
    answers = [
        {"content": [{"type": "server_tool_use", "id": "s1", "name": "web_search", "input": {"query": "q"}}], "stop_reason": "pause_turn", "usage": {"input_tokens": 10, "output_tokens": 1}},
        {"content": [{"type": "text", "text": '{"line": "New words."}'}], "stop_reason": "end_turn", "usage": {"input_tokens": 20, "output_tokens": 5}},
    ]
    seen: list[dict[str, Any]] = []

    def send(req):
        seen.append(json.loads(json.dumps(req)))
        return answers[len(seen) - 1]

    c = ClaudeClient("claude-sonnet-4-5", Prices(), send)
    assert c.ask_json("sys", "p", {"type": "object", "required": ["line"]}, searches=1) == {"line": "New words."}
    assert seen[1]["messages"][-1] == {"role": "assistant", "content": answers[0]["content"]}
    assert c.usage.tokens_in == 30


# ---------------------------------------------------------------- jobs (mock)


def test_angles_need_a_search_first(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    with pytest.raises(JobError) as e:
        llm_jobs.angles(Ctx(), {**BASE, "topic": "x"})
    assert e.value.code == "search_first"
    out = llm_jobs.angles(Ctx(), {**BASE, "topic": "x", "searched": True, "results": RESULTS})
    assert 1 <= len(out["angles"]) <= 5
    assert all(set(a["nearest_video_ids"]) <= {"vid00000001"} for a in out["angles"])


def test_script_parts_come_in_two_with_facts_and_content_hits(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    d = {**BASE, "searched": True, "results": RESULTS, "topic": "gaming phones", "target_minutes": 10}
    p1 = llm_jobs.script_part(Ctx(), {**d, "part": 1})
    assert p1["script"].startswith("# ") and p1["facts"] and p1["words"] > 10
    with pytest.raises(JobError):
        llm_jobs.script_part(Ctx(), {**d, "part": 2})
    p2 = llm_jobs.script_part(Ctx(), {**d, "part": 2, "part1": p1["script"]})
    assert p2["part"] == 2 and p2["facts"]
    assert p1["content_hits"] == []


def test_auto_script_writes_the_whole_script_without_a_search(monkeypatch):
    """Phase A2: the owner's own idea needs no YouTube search; the script comes in one go with chapters and facts."""
    monkeypatch.setenv("LLM_MOCK", "1")
    seen: list[dict[str, Any]] = []
    base = mock_sender()

    def spy(req):
        seen.append(req)
        return base(req)

    llm_jobs.SENDER = spy
    out = llm_jobs.auto_script(Ctx(), {**BASE, "topic": "Every failed LG phone explained", "title": "Every FAILED LG Phone", "target_minutes": 3, "hint": "The script was 120 words; it needs about 537."})
    assert out["target_words"] == 537
    assert out["chapters"] >= 3 and out["script"].startswith("# ")
    assert 0.85 * 537 <= out["words"] <= 1.3 * 537
    assert out["facts"] and out["content_hits"] == []
    assert out["usage"]["cost_inr"] > 0
    prompt = seen[0]["messages"][0]["content"]
    assert "Every failed LG phone explained" in prompt
    assert "The last try was refused for this reason" in prompt and "needs about 537" in prompt
    assert "about 537 words at 179 words a minute" in prompt
    for rule in REQUIRED_RULES:
        assert rule in seen[0]["system"]


def test_auto_script_for_a_tamil_channel_asks_for_tamil(monkeypatch):
    """22/12/2026: a Tamil channel's script must be Tamil (its voice is Tamil); English channels get no such line."""
    monkeypatch.setenv("LLM_MOCK", "1")
    seen: list[dict[str, Any]] = []
    base = mock_sender()

    def spy(req):
        seen.append(req)
        return base(req)

    llm_jobs.SENDER = spy
    llm_jobs.auto_script(Ctx(), {**BASE, "topic": "Billing software for pharmacies", "target_minutes": 2, "language": "ta"})
    llm_jobs.auto_script(Ctx(), {**BASE, "topic": "Every failed LG phone explained", "target_minutes": 2})
    assert "write the whole script in Tamil" in seen[0]["messages"][0]["content"]
    assert "Tamil" not in seen[1]["messages"][0]["content"]


def test_auto_script_asks_again_when_chapters_are_missing(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    answers = [
        json.dumps({"script": "Just one long paragraph with no headings at all, which the description cannot use.", "facts_to_check": []}),
        json.dumps({"script": "# One\n\nFirst part of the story here.\n\n# Two\n\nSecond part.\n\n# Three\n\nThird part.", "facts_to_check": []}),
    ]
    prompts: list[str] = []

    def send(req):
        prompts.append(json.dumps(req["messages"]))
        text = answers.pop(0)
        return {"id": "m", "type": "message", "role": "assistant", "model": req["model"], "content": [{"type": "text", "text": text}], "stop_reason": "end_turn", "usage": {"input_tokens": 10, "output_tokens": 10}}

    llm_jobs.SENDER = send
    out = llm_jobs.auto_script(Ctx(), {**BASE, "topic": "Dead phones", "target_minutes": 1})
    assert out["chapters"] == 3
    assert "chapter headings" in prompts[1]


def test_auto_script_needs_a_topic(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    with pytest.raises(JobError) as e:
        llm_jobs.auto_script(Ctx(), {**BASE, "topic": "  "})
    assert e.value.code == "bad_input"


def test_auto_script_is_registered_on_the_cpu_pool():
    from studio_worker.jobs import COMPUTE, REGISTRY

    assert REGISTRY["llm.auto_script"] is llm_jobs.auto_script and COMPUTE["llm.auto_script"] == "cpu"


def test_job_runs_end_to_end_and_reports_claude_cost(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    app = FakeApp(SECRET)
    http = httpx.Client(transport=httpx.MockTransport(app.handler))
    req = {
        "job_id": JOB,
        "type": "llm.rewrite_line",
        "compute": "cpu",
        "input": {**BASE, "line": "The phone sold two million units.", "reason": "similar", "competitor_line": "It sold two million.", "context": ""},
        "sealed_keys": seal(derive_keys(SECRET).seal, JOB, {"anthropic_api_key": FAKE_KEY}),
        "callback_base": "http://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=http, min_interval=0)
    assert body is not None and body["status"] == "done"
    assert body["result"]["line"].startswith("Put simply")
    assert body["usage"]["cost_inr"] > 0 and body["usage"]["unit_label"] == "tokens"
    assert FAKE_KEY not in json.dumps(app.calls)


def test_each_fact_check_batch_is_capped_even_when_the_app_sends_the_whole_runs_room(monkeypatch):
    # The app sends batches × 3,000 as max_tokens for the whole run; one batch must never use more than 3,000.
    monkeypatch.setenv("LLM_MOCK", "1")
    calls: list[dict[str, Any]] = []
    base = mock_sender()
    llm_jobs.SENDER = lambda req: (calls.append(req), base(req))[1]
    facts = [{"id": f"f{i}", "claim": f"Claim {i}", "line": f"Line {i}"} for i in range(1, 10)]
    llm_jobs.fact_check(Ctx(), {**BASE, "facts": facts, "max_tokens": 9000})
    assert len(calls) == 3
    assert all(c["max_tokens"] == llm_jobs.FACT_BATCH_MAX_TOKENS == 3000 for c in calls)


def test_a_claude_job_that_fails_part_way_still_reports_what_it_spent():
    rec = Recorded((200, "not-json.json"))
    llm_jobs.SENDER = rec.sender()
    ctx = Ctx()
    with pytest.raises(JobError):
        llm_jobs.titles(ctx, {**BASE, "searched": True, "results": RESULTS, "topic": "t"})
    assert ctx.usage["tokens_in"] > 0 and ctx.usage["cost_usd"] > 0 and ctx.usage["cost_inr"] > 0


def test_a_failed_job_sends_its_claude_cost_to_the_app(monkeypatch):
    app = FakeApp(SECRET)
    http = httpx.Client(transport=httpx.MockTransport(app.handler))
    rec = Recorded((200, "not-json.json"))
    llm_jobs.SENDER = rec.sender()
    req = {
        "job_id": JOB,
        "type": "llm.titles",
        "compute": "cpu",
        "input": {**BASE, "searched": True, "results": RESULTS, "topic": "t"},
        "sealed_keys": seal(derive_keys(SECRET).seal, JOB, {"anthropic_api_key": FAKE_KEY}),
        "callback_base": "http://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=http, min_interval=0)
    assert body is not None and body["status"] == "failed" and body["error_code"] == "bad_answer"
    assert body["usage"]["cost_usd"] > 0 and body["usage"]["compute_seconds"] >= 0


def test_sonnet_5_5_runs_with_thinking_off_and_older_models_send_no_thinking_field():
    from studio_worker.llm.client import DEFAULT_MODEL, thinking_for

    assert DEFAULT_MODEL == "claude-sonnet-5-5"
    assert thinking_for("claude-sonnet-5-5") == {"type": "between_tools"}
    assert thinking_for("claude-sonnet-5") is None and thinking_for("claude-sonnet-4-6") is None
    seen: list[dict[str, Any]] = []

    def send(req):
        seen.append(req)
        return {"content": [{"type": "text", "text": "OK"}], "stop_reason": "end_turn", "usage": {"input_tokens": 3, "output_tokens": 1}}

    ClaudeClient("claude-sonnet-5-5", Prices(), send).ask_text("Reply with the word OK.")
    assert seen[0]["thinking"] == {"type": "between_tools"}
    ClaudeClient("claude-haiku-4-5", Prices(), send).ask_text("Reply with the word OK.")
    assert "thinking" not in seen[1]
    # Defaults match the claude-sonnet-5-5 price: $2 in, $10 out per million tokens.
    assert (Prices().in_per_mtok, Prices().out_per_mtok) == (2.0, 10.0)
