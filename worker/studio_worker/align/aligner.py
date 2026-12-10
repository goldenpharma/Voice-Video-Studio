"""Forced alignment of a real voiceover to its script (method from the owner's skills, build decisions step 7).

1. Script → paragraphs → sentences. Lines starting with `#` or `Chapter` are chapter headings (not spoken).
2. Script words and heard words are normalised the same way (normalise.py).
3. difflib.SequenceMatcher(autojunk=False); matching blocks of 2+ tokens are anchors; times for the other
   script tokens are interpolated between anchors. 50–70% matched is normal.
4. Every unmatched run of 6+ script tokens is reported with what was heard instead (a changed line).
5. Each sentence starts at the time of its first word, snapped to the end of the nearest pause that ends within
   −1.5 s…+0.6 s of it; the cut goes 0.12 s before speech resumes. Manual overrides win.
6. Sentences tile the audio: the first starts at 0, each ends where the next starts, the last ends at the end.
"""

from __future__ import annotations

import bisect
import difflib
import re
from dataclasses import dataclass, field
from typing import Any

from ..voice.chunking import split_sentences
from .normalise import tokenize_words

SNAP_BEFORE = 1.5
SNAP_AFTER = 0.6
CUT_LEAD = 0.12
NO_PAUSE_LEAD = 0.1
MIN_ANCHOR = 2
UNMATCHED_RUN = 6
TOKEN_SECONDS = 0.3  # extrapolation step outside the first/last anchor (as in the skill)
MIN_SENTENCE = 0.05

_HEADING = re.compile(r"^\s*(#{1,6}\s*\S.*|chapter\b.*)$", re.I)
_CHAPTER_PREFIX = re.compile(r"^\s*(?:#{1,6}\s*)?(?:chapter\s+[\w.-]+\s*[:.\-–—]?\s*)?", re.I)
_PARA_SPLIT = re.compile(r"\n[ \t]*\n+")


def heading_title(line: str) -> str:
    raw = line.strip().lstrip("#").strip()
    title = _CHAPTER_PREFIX.sub("", line.strip()).strip()
    return (title or raw)[:100]


@dataclass
class ScriptSentence:
    text: str
    para: int
    heading: str | None = None  # a chapter starts here with this title


def parse_script(script: str) -> list[ScriptSentence]:
    """Paragraphs and sentences; heading lines mark the next sentence as a chapter start."""
    text = script.replace("\r\n", "\n").replace("\r", "\n")
    out: list[ScriptSentence] = []
    pending: str | None = None
    para = 0
    for block in _PARA_SPLIT.split(text):
        spoken_lines: list[str] = []
        for line in block.split("\n"):
            if _HEADING.match(line) and line.strip():
                if spoken_lines:  # a heading inside a paragraph closes what came before it
                    para = _emit(out, " ".join(spoken_lines), para, pending)
                    pending = None
                    spoken_lines = []
                pending = heading_title(line)
            elif line.strip():
                spoken_lines.append(line.strip())
        if spoken_lines:
            para = _emit(out, " ".join(spoken_lines), para, pending)
            pending = None
    return out


def _emit(out: list[ScriptSentence], paragraph: str, para: int, heading: str | None) -> int:
    clean = re.sub(r"\s+", " ", paragraph).strip()
    for k, s in enumerate(split_sentences(clean)):
        out.append(ScriptSentence(s, para, heading if k == 0 else None))
    return para + 1


def plain_script(script: str) -> str:
    """The spoken script only (headings removed), paragraphs kept."""
    paras: dict[int, list[str]] = {}
    for s in parse_script(script):
        paras.setdefault(s.para, []).append(s.text)
    return "\n\n".join(" ".join(v) for _, v in sorted(paras.items()))


@dataclass
class Alignment:
    sentences: list[dict[str, Any]]
    match_percent: float
    unmatched_runs: list[dict[str, Any]]
    chapters: list[dict[str, Any]]
    words: list[dict[str, Any]] = field(default_factory=list)
    # Share of script words outside unmatched runs of 6+ (the "heard" figure on the check card).
    heard_percent: float = 100.0


def _heard_tokens(words: list[dict[str, Any]], lang: str) -> tuple[list[str], list[float], list[int]]:
    toks = tokenize_words([str(w.get("w", "")) for w in words], lang)
    per: dict[int, int] = {}
    for _, i in toks:
        per[i] = per.get(i, 0) + 1
    seen: dict[int, int] = {}
    names: list[str] = []
    times: list[float] = []
    src: list[int] = []
    for t, i in toks:
        k = seen.get(i, 0)
        seen[i] = k + 1
        s = float(words[i].get("s", 0.0))
        e = float(words[i].get("e", s))
        names.append(t)
        times.append(s + (e - s) * k / per[i])
        src.append(i)
    return names, times, src


def interpolate(n: int, anchors: dict[int, float]) -> list[float]:
    """Time for every token: straight lines between anchors, 0.3 s per token outside them."""
    if n == 0:
        return []
    if not anchors:
        return [TOKEN_SECONDS * i for i in range(n)]
    keys = sorted(anchors)
    out: list[float] = []
    for i in range(n):
        if i in anchors:
            out.append(anchors[i])
            continue
        j = bisect.bisect_left(keys, i)
        prev = keys[j - 1] if j > 0 else None
        nxt = keys[j] if j < len(keys) else None
        if prev is not None and nxt is not None:
            out.append(anchors[prev] + (anchors[nxt] - anchors[prev]) * (i - prev) / (nxt - prev))
        elif prev is not None:
            out.append(anchors[prev] + TOKEN_SECONDS * (i - prev))
        else:
            assert nxt is not None
            out.append(anchors[nxt] - TOKEN_SECONDS * (nxt - i))
    return out


def snap(t: float, pauses: list[tuple[float, float]]) -> tuple[float, bool]:
    """Cut time for a sentence whose first word is at `t`: inside the nearest pause ending within −1.5…+0.6 s."""
    cands = [(a, b) for a, b in pauses if t - SNAP_BEFORE <= b <= t + SNAP_AFTER]
    if not cands:
        return t - NO_PAUSE_LEAD, False
    a, b = min(cands, key=lambda p: abs(p[1] - t))
    return max(a, b - CUT_LEAD), True


def align(
    script: str,
    heard_words: list[dict[str, Any]],
    pauses: list[tuple[float, float]] | list[list[float]],
    duration: float,
    lang: str = "en-US",
    brand_map: dict[str, str] | None = None,
    overrides: dict[str, float] | None = None,
) -> Alignment:
    sents = parse_script(script)
    pause_list = sorted((float(p[0]), float(p[1])) for p in pauses)
    # Script tokens with their sentence and word.
    disp: list[tuple[str, int]] = []  # (word, sentence)
    for si, s in enumerate(sents):
        disp.extend((w, si) for w in s.text.split())
    s_toks = tokenize_words([w for w, _ in disp], lang, brand_map)
    s_names = [t for t, _ in s_toks]
    s_word = [i for _, i in s_toks]
    h_names, h_times, h_src = _heard_tokens(heard_words, lang)

    sm = difflib.SequenceMatcher(None, s_names, h_names, autojunk=False)
    anchors: dict[int, float] = {}
    anchor_heard: dict[int, int] = {}
    for b in sm.get_matching_blocks():
        if b.size >= MIN_ANCHOR:
            for k in range(b.size):
                anchors[b.a + k] = h_times[b.b + k]
                anchor_heard[b.a + k] = b.b + k
    times = interpolate(len(s_names), anchors)
    times = [min(max(0.0, t), duration) for t in times]
    match_percent = round(100.0 * len(anchors) / len(s_names), 1) if s_names else 0.0

    # First token of each script word, and of each sentence.
    word_first: dict[int, int] = {}
    word_last: dict[int, int] = {}
    for ti, wi in enumerate(s_word):
        word_first.setdefault(wi, ti)
        word_last[wi] = ti
    sent_tokens: dict[int, list[int]] = {}
    for ti, wi in enumerate(s_word):
        sent_tokens.setdefault(disp[wi][1], []).append(ti)

    # Sentence starts, snapped to pauses; overrides win; always moving forward.
    ov = {int(k): float(v) for k, v in (overrides or {}).items() if str(k).lstrip("-").isdigit()}
    starts: list[float] = []
    snapped: list[bool] = []
    last_t = 0.0
    for si in range(len(sents)):
        toks = sent_tokens.get(si)
        raw = times[toks[0]] if toks else last_t
        last_t = raw
        if si == 0:
            cut, ok = 0.0, True
        elif si in ov:
            cut, ok = ov[si], True
        else:
            cut, ok = snap(raw, pause_list)
        if starts:
            cut = max(cut, starts[-1] + MIN_SENTENCE)
        cut = min(cut, max(0.0, duration - MIN_SENTENCE * (len(sents) - si)))
        starts.append(round(cut, 3))
        snapped.append(ok)

    chapters: list[dict[str, Any]] = []
    sentences: list[dict[str, Any]] = []
    for si, s in enumerate(sents):
        if s.heading is not None:
            chapters.append({"no": len(chapters) + 1, "title": s.heading, "sentence_index": si, "t0": starts[si]})
        toks = sent_tokens.get(si, [])
        hit = sum(1 for t in toks if t in anchors)
        t1 = starts[si + 1] if si + 1 < len(sents) else round(duration, 3)
        sentences.append(
            {
                "i": si,
                "para": s.para,
                "chapter_no": len(chapters) if chapters else None,
                "text": s.text,
                "t0": starts[si],
                "t1": t1,
                "matched": bool(toks) and hit / len(toks) >= 0.5,
                "match": round(100.0 * hit / len(toks), 1) if toks else 0.0,
                "in_pause": snapped[si],
            }
        )

    # Timed script words (for subtitles and captions).
    words_out: list[dict[str, Any]] = []
    for wi, (w, si) in enumerate(disp):
        ti = word_first.get(wi)
        s0 = times[ti] if ti is not None else (words_out[-1]["e"] if words_out else 0.0)
        end = None
        if ti is not None:
            last_ti = word_last[wi]
            if last_ti in anchor_heard:
                end = float(heard_words[h_src[anchor_heard[last_ti]]].get("e", s0))
        words_out.append({"w": w, "s": round(s0, 3), "e": round(end if end is not None else s0 + TOKEN_SECONDS, 3), "i": si})
    for k in range(len(words_out) - 1):
        words_out[k]["e"] = round(max(words_out[k]["s"], min(words_out[k]["e"], words_out[k + 1]["s"])), 3)
    if words_out:
        words_out[-1]["e"] = round(min(max(words_out[-1]["e"], words_out[-1]["s"]), duration), 3)

    runs = _unmatched(s_names, s_word, disp, anchors, anchor_heard, h_src, heard_words, times)
    missed = sum(int(r["words"]) for r in runs)
    heard_percent = round(100.0 * (1 - missed / len(s_names)), 1) if s_names else 0.0
    return Alignment(sentences, match_percent, runs, chapters, words_out, heard_percent)


def _unmatched(
    s_names: list[str],
    s_word: list[int],
    disp: list[tuple[str, int]],
    anchors: dict[int, float],
    anchor_heard: dict[int, int],
    h_src: list[int],
    heard_words: list[dict[str, Any]],
    times: list[float],
) -> list[dict[str, Any]]:
    runs: list[dict[str, Any]] = []
    i = 0
    n = len(s_names)
    while i < n:
        if i in anchors:
            i += 1
            continue
        j = i
        while j < n and j not in anchors:
            j += 1
        if j - i >= UNMATCHED_RUN:
            w0, w1 = s_word[i], s_word[j - 1]
            # What was heard between the anchors on either side of the run.
            hb = anchor_heard[i - 1] + 1 if i - 1 in anchor_heard else 0
            he = anchor_heard[j] if j in anchor_heard else len(h_src)
            hw = sorted({h_src[k] for k in range(hb, he)})
            heard = " ".join(str(heard_words[k].get("w", "")) for k in hw).strip()
            runs.append(
                {
                    "script": " ".join(w for w, _ in disp[w0 : w1 + 1]),
                    "heard": heard,
                    "t0": round(times[i], 2),
                    "t1": round(float(heard_words[hw[-1]].get("e", times[j - 1])) if hw else times[j - 1], 2),
                    "sentences": sorted({disp[w][1] for w in range(w0, w1 + 1)}),
                    "words": j - i,
                }
            )
        i = j
    return runs
