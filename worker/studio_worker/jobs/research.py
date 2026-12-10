"""Phase 6 research jobs on the CPU pool (free, no key):

- research.transcripts: fetches each picked competitor video's public caption track (youtube-transcript-api).
  A transcript that cannot be fetched comes back as "paste needed" so the member can paste it.
- research.similarity: compares the script with the competitor transcripts (studio_worker/llm/similarity.py).
"""

from __future__ import annotations

import os
import re
from typing import Any, Callable

from ..common.errors import JobError
from ..llm.similarity import compare

MAX_TRANSCRIPT_CHARS = 60_000
MAX_VIDEOS = 5

# (video_id) -> transcript text; raises on failure. Tests may replace it.
Fetcher = Callable[[str], str]
FETCHER: Fetcher | None = None

MOCK_TRANSCRIPT = (
    "Welcome back. Today we look at the phones that failed. "
    "In two thousand three a gaming phone launched with huge adverts and almost nobody bought it. "
    "The buttons were awkward and you had to take the battery out to change a game. "
    "By the end, the shelves were full and the company moved on."
)


def _youtube_fetch(video_id: str) -> str:
    from youtube_transcript_api import YouTubeTranscriptApi  # imported here: only this job needs it

    fetched = YouTubeTranscriptApi().fetch(video_id, languages=["en", "en-US", "en-GB"])
    return " ".join(str(getattr(s, "text", "")).replace("\n", " ").strip() for s in fetched)


def _fetcher() -> Fetcher:
    if FETCHER is not None:
        return FETCHER
    from ..common import pretend

    if os.environ.get("LLM_MOCK") == "1" or pretend.on():
        return lambda _vid: MOCK_TRANSCRIPT
    return _youtube_fetch


def _clean(text: str) -> str:
    text = re.sub(r"\[(?:music|applause|laughter)\]", " ", text, flags=re.I)
    return re.sub(r"\s+", " ", text).strip()[:MAX_TRANSCRIPT_CHARS]


def transcripts(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    videos = [v for v in (data.get("videos") or []) if isinstance(v, dict) and re.match(r"^[\w-]{6,20}$", str(v.get("id") or ""))][:MAX_VIDEOS]
    if not videos:
        raise JobError("bad_input", "no videos to fetch")
    fetch = _fetcher()
    out: list[dict[str, Any]] = []
    for i, v in enumerate(videos):
        ctx.progress(5 + 90 * i / len(videos), f"Fetching transcript {i + 1} of {len(videos)}", force=True)
        try:
            text = _clean(fetch(str(v["id"])))
        except Exception:  # noqa: BLE001 - any failure (no captions, blocked, network) means "paste it"
            text = ""
        out.append({"id": v["id"], "status": "ok" if len(text) >= 40 else "paste_needed", "text": text if len(text) >= 40 else ""})
    got = sum(1 for o in out if o["status"] == "ok")
    return {"transcripts": out, "summary": f"Fetched {got} of {len(out)} transcripts."}


def similarity(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    script = str(data.get("script") or "")
    items = [t for t in (data.get("transcripts") or []) if isinstance(t, dict) and t.get("text")]
    ctx.progress(20, "Comparing your lines with the competitors'")
    rows = compare(script, items) if script.strip() and items else []
    return {"matches": rows, "too_close": len(rows), "compared": len(items)}
