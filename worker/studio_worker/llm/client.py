"""Claude client wrapper for the worker (Phase 6).

- Model and prices come from the job input (the owner sets them in Settings); nothing is hard-wired here.
- Every call asks for JSON, validates it against a small schema and makes one repair attempt, then fails.
- Usage (input/output tokens and web searches) is added up and turned into a cost in $ and ₹ for the app.
- `LLM_MOCK=1` swaps the real API for canned answers (tests and local work need no key and no money).
- The key is used in memory only. Errors carry short codes, never the key or the response body.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from typing import Any, Callable

from ..common.errors import JobError
from .schemas import validate

# Send-function: takes the Messages API request (dict) and returns the response as a plain dict.
Sender = Callable[[dict[str, Any]], dict[str, Any]]

MAX_PAUSE_TURNS = 3
DEFAULT_MODEL = "claude-sonnet-5-5"


def thinking_for(model: str) -> dict[str, Any] | None:
    """These jobs ask for short JSON answers with small token limits, so thinking stays off.

    Claude Sonnet 5.5 thinks by default and rejects {"type": "disabled"}; its way to turn thinking off is
    {"type": "between_tools"}. Other models get no thinking field (older ones then run without thinking).
    """
    return {"type": "between_tools"} if re.match(r"^claude-sonnet-5-5(?:$|[^0-9])", model) else None


# The most output room any job asks for in one answer.
MAX_ANSWER_TOKENS = 16000


@dataclass
class Prices:
    in_per_mtok: float = 2.0
    out_per_mtok: float = 10.0
    search_per_1000: float = 10.0
    usd_inr_rate: float = 95.0

    @classmethod
    def from_input(cls, data: dict[str, Any]) -> "Prices":
        p = data.get("prices") or {}

        def num(v: Any, d: float) -> float:
            try:
                f = float(v)
            except (TypeError, ValueError):
                return d
            return f if f >= 0 else d

        return cls(
            in_per_mtok=num(p.get("in_per_mtok"), 2.0),
            out_per_mtok=num(p.get("out_per_mtok"), 10.0),
            search_per_1000=num(p.get("search_per_1000"), 10.0),
            usd_inr_rate=num(data.get("usd_inr_rate"), 95.0) or 95.0,
        )


@dataclass
class Usage:
    tokens_in: int = 0
    tokens_out: int = 0
    searches: int = 0
    calls: int = 0

    def add(self, raw: dict[str, Any] | None) -> None:
        raw = raw or {}
        self.calls += 1
        self.tokens_in += int(raw.get("input_tokens") or 0) + int(raw.get("cache_creation_input_tokens") or 0) + int(raw.get("cache_read_input_tokens") or 0)
        self.tokens_out += int(raw.get("output_tokens") or 0)
        stu = raw.get("server_tool_use") or {}
        self.searches += int(stu.get("web_search_requests") or 0)

    def cost_usd(self, p: Prices) -> float:
        return self.tokens_in / 1e6 * p.in_per_mtok + self.tokens_out / 1e6 * p.out_per_mtok + self.searches / 1000 * p.search_per_1000

    def report(self, p: Prices) -> dict[str, Any]:
        usd = round(self.cost_usd(p), 6)
        return {
            "tokens_in": self.tokens_in,
            "tokens_out": self.tokens_out,
            "searches": self.searches,
            "cost_usd": usd,
            "cost_inr": round(usd * p.usd_inr_rate, 2),
            "units": self.tokens_in + self.tokens_out,
            "unit_label": "tokens",
        }


def web_search_tool(model: str, max_uses: int) -> dict[str, Any]:
    """Claude's web search tool. Models before 4.6 take the basic version."""
    old = bool(re.match(r"^claude-(?:3|(?:opus|sonnet|haiku)-4-[0-5](?:\b|-|$)|(?:opus|sonnet|haiku)-4-\d{8})", model))
    return {"type": "web_search_20250305" if old else "web_search_20260318", "name": "web_search", "max_uses": max(1, int(max_uses))}


def extract_json(text: str) -> Any:
    """The JSON object in an answer (tolerates ```json fences and a line of words around it)."""
    t = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", t, re.S)
    if fence:
        t = fence.group(1)
    start, end = t.find("{"), t.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object")
    return json.loads(t[start : end + 1])


def text_of(content: list[dict[str, Any]]) -> str:
    return "".join(b.get("text", "") for b in content if b.get("type") == "text")


def sdk_sender(api_key: str, http_client: Any = None) -> Sender:
    """Real calls through the official `anthropic` Python package."""
    import anthropic

    client = anthropic.Anthropic(api_key=api_key, max_retries=1, timeout=600.0, **({"http_client": http_client} if http_client is not None else {}))

    def send(req: dict[str, Any]) -> dict[str, Any]:
        try:
            msg = client.messages.create(**req)
        except anthropic.AuthenticationError as exc:
            raise JobError("bad_key", "Claude refused the key") from exc
        except anthropic.PermissionDeniedError as exc:
            raise JobError("bad_key", "Claude refused the key") from exc
        except anthropic.NotFoundError as exc:
            raise JobError("bad_model", "Claude does not know this model name") from exc
        except anthropic.RateLimitError as exc:
            raise JobError("provider_5xx", "Claude is busy (429)") from exc
        except anthropic.BadRequestError as exc:
            low = str(getattr(exc, "message", "")).lower()
            if "credit" in low or "billing" in low or "balance" in low:
                raise JobError("provider_quota", "Claude account is out of credit") from exc
            raise JobError("bad_input", "Claude did not accept the request (400)") from exc
        except anthropic.APIStatusError as exc:
            if exc.status_code == 402:
                raise JobError("provider_quota", "Claude account is out of credit") from exc
            raise JobError("provider_5xx", f"Claude answered {exc.status_code}") from exc
        except (anthropic.APIConnectionError, anthropic.APITimeoutError) as exc:
            raise JobError("provider_5xx", "Claude did not answer") from exc
        return msg.model_dump(mode="json")

    return send


@dataclass
class ClaudeClient:
    model: str
    prices: Prices
    sender: Sender
    usage: Usage = field(default_factory=Usage)
    # The job context: its `usage` is kept current after every call, so a job that fails part-way still
    # reports what was really spent and the app settles it (rule 4) instead of giving the reservation back.
    ctx: Any = None

    @classmethod
    def for_job(cls, ctx: Any, data: dict[str, Any], *, sender: Sender | None = None) -> "ClaudeClient":
        model = str(data.get("model") or DEFAULT_MODEL)
        if not re.match(r"^[a-z0-9][a-z0-9.\-]{2,79}$", model):
            raise JobError("bad_model", "model name looks wrong")
        prices = Prices.from_input(data)
        if sender is None:
            from ..common import pretend

            if os.environ.get("LLM_MOCK") == "1" or pretend.on():
                from .mock import mock_sender

                sender = mock_sender()
            else:
                sender = sdk_sender(ctx.key("anthropic_api_key"))
        return cls(model=model, prices=prices, sender=sender, ctx=ctx)

    def _send(self, req: dict[str, Any]) -> dict[str, Any]:
        res = self.sender(req)
        self.usage.add(res.get("usage"))
        if self.ctx is not None:
            try:
                self.ctx.usage = self.report()
            except AttributeError:
                pass
        if res.get("stop_reason") == "refusal":
            raise JobError("refused", "Claude declined this request")
        return res

    def _run(self, system: str, messages: list[dict[str, Any]], max_tokens: int, tools: list[dict[str, Any]] | None) -> tuple[list[dict[str, Any]], str]:
        req: dict[str, Any] = {"model": self.model, "max_tokens": max_tokens, "messages": list(messages)}
        if system:
            req["system"] = system
        if tools:
            req["tools"] = tools
        thinking = thinking_for(self.model)
        if thinking:
            req["thinking"] = thinking
        res = self._send(req)
        content = list(res.get("content") or [])
        turns = 0
        # Web search can pause a long turn; send the paused answer back unchanged to let it carry on.
        while res.get("stop_reason") == "pause_turn" and turns < MAX_PAUSE_TURNS:
            turns += 1
            req["messages"] = list(messages) + [{"role": "assistant", "content": content}]
            res = self._send(req)
            content = content + list(res.get("content") or [])
        return content, str(res.get("stop_reason") or "")

    def ask_json(
        self,
        system: str,
        prompt: str,
        schema: dict[str, Any],
        *,
        max_tokens: int = 4000,
        searches: int = 0,
        check: Callable[[Any], str | None] | None = None,
    ) -> Any:
        """One answer as validated JSON. One repair attempt when the answer does not fit, then `bad_answer`."""
        tools = [web_search_tool(self.model, searches)] if searches > 0 else None
        messages: list[dict[str, Any]] = [{"role": "user", "content": prompt}]
        problem = ""
        limit = max_tokens
        for attempt in range(2):
            content, stop = self._run(system, messages, limit, tools)
            text = text_of(content)
            try:
                data = extract_json(text)
                problem = validate(data, schema) or (check(data) if check else None) or ""
            except (ValueError, json.JSONDecodeError):
                problem = "the answer was not one JSON object"
            if stop == "max_tokens" and problem:
                problem = f"Claude's answer was cut off at the {limit:,}-token limit"
                if attempt == 0:
                    # Asking again with the same room would be cut off again: give it twice the room (at most 16,000).
                    limit = min(MAX_ANSWER_TOKENS, limit * 2)
            if not problem:
                return data
            if attempt == 0:
                # Repair: show only the text back (no tool blocks) and ask for the corrected JSON.
                messages = [
                    {"role": "user", "content": prompt},
                    {"role": "assistant", "content": text[:20000] or "(no text)"},
                    {"role": "user", "content": f"That answer cannot be used: {problem}. Reply again with only the corrected JSON object, nothing else."},
                ]
                tools = None
        raise JobError("bad_answer", problem[:300])

    def ask_text(self, prompt: str, *, max_tokens: int = 5) -> str:
        content, _ = self._run("", [{"role": "user", "content": prompt}], max_tokens, None)
        return text_of(content)

    def report(self) -> dict[str, Any]:
        return self.usage.report(self.prices)
