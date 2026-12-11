"""Forced alignment of a real voiceover to its script (method from the owner's skills, build decisions step 7).

1. Script → paragraphs → sentences. Lines starting with `#` or `Chapter` are chapter headings (not spoken).
2. Script words and heard words are normalised the same way (normalise.py).
3. difflib.SequenceMatcher(autojunk=False); matching blocks of 2+ tokens are anchors; times for the other
   script tokens are interpolated between anchors. 50–70% matched is normal.
4. Every unmatched run of 6+ script tokens is reported with what was heard instead (a changed line).
5. Each sentence starts at the time of its first word, snapped to the end of the nearest pause that ends within
   −1.5 s…+0.6 s of it; the cut goes 0.12 s before speech resumes. Manual overrides win.
   When the heard words can be placed (fix 22), the cut may only go in the gap between the last word of one
   sentence and the first word of the next: in a detected pause there, else in the gap itself (80 ms or longer
   counts as a pause, and is added to the pause list), never at a breath pause inside a sentence.
   No sentence is left shorter than it needs (about 0.15 s a word, at least 0.5 s): its next cut moves to a
   later pause. In Tamil, loanwords in Tamil letters match their English spelling (loanwords.py).
6. Sentences tile the audio: the first starts at 0, each ends where the next starts, the last ends at the end.
"""

from __future__ import annotations

import bisect
import difflib
import re
from dataclasses import dataclass, field
from typing import Any

from ..voice.chunking import split_sentences
from .loanwords import cross_script
from .normalise import tokenize_words

SNAP_BEFORE = 1.5
SNAP_AFTER = 0.6
CUT_LEAD = 0.12
NO_PAUSE_LEAD = 0.1
MIN_ANCHOR = 2
UNMATCHED_RUN = 6
TOKEN_SECONDS = 0.3  # extrapolation step outside the first/last anchor (as in the skill)
MIN_SENTENCE = 0.05
# A sentence's least time (11/12/2026: Tamil scenes of 0.0 s): 0.15 s a word, 0.5…3 s.
NEED_PER_TOKEN = 0.15
MIN_NEED = 0.5
MAX_NEED = 3.0
BOUNDARY_TOLERANCE = 0.15  # a detected pause may reach this far past the words on either side
GAP_AS_PAUSE = 0.08  # a gap between two sentences' words this long counts as a pause for the cut check
MAX_GAP_CHOICES = 6
PAUSE_TOLERANCE = 0.05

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
    # Detected pauses plus the word gaps used as cuts (fix 22), for the "cut on a pause" check.
    pauses: list[tuple[float, float]] = field(default_factory=list)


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


def _fit_to_speech(times: list[float], anchors: dict[int, float], heard_words: list[dict[str, Any]]) -> list[float]:
    """Script words outside the anchors stay inside the time the voice actually speaks: with no anchor at all
    they are spread evenly over the speech, and words before the first / after the last anchor are squeezed in
    when 0.3 s a word would run past the first / last heard word."""
    if not times or not heard_words:
        return times
    first = float(heard_words[0].get("s", 0.0))
    last = float(heard_words[-1].get("e", heard_words[-1].get("s", first)))
    n = len(times)
    if not anchors:
        step = (last - first) / n if n else 0.0
        return [first + step * i for i in range(n)]
    out = list(times)
    lo, hi = min(anchors), max(anchors)
    if lo > 0 and out[0] < first:
        span = max(0.0, anchors[lo] - first)
        out[:lo] = [first + span * i / lo for i in range(lo)]
    tail = n - 1 - hi
    if tail > 0 and out[-1] > last:
        span = max(0.0, last - anchors[hi])
        out[hi + 1 :] = [anchors[hi] + span * k / (tail + 1) for k in range(1, tail + 1)]
    return out


def snap(t: float, pauses: list[tuple[float, float]]) -> tuple[float, bool]:
    """Cut time for a sentence whose first word is at `t`: inside the nearest pause ending within −1.5…+0.6 s."""
    cands = [(a, b) for a, b in pauses if t - SNAP_BEFORE <= b <= t + SNAP_AFTER]
    if not cands:
        return t - NO_PAUSE_LEAD, False
    a, b = min(cands, key=lambda p: abs(p[1] - t))
    return max(a, b - CUT_LEAD), True


def _word_gaps(heard_words: list[dict[str, Any]]) -> list[tuple[float, float]]:
    """The gap after each heard word: (end of word k, start of word k+1); index k is the word before the gap."""
    out: list[tuple[float, float]] = []
    for k in range(len(heard_words) - 1):
        e = float(heard_words[k].get("e", heard_words[k].get("s", 0.0)))
        s = float(heard_words[k + 1].get("s", e))
        out.append((round(e, 3), round(max(e, s), 3)))
    return out


def _cut_in_gap(gap: tuple[float, float], pauses: list[tuple[float, float]]) -> tuple[float, tuple[float, float] | None]:
    """Where to cut inside the gap between two sentences: in a detected pause that overlaps it (±0.15 s), 0.12 s
    before speech resumes but no more than 0.15 s past the gap (heard word times are a little loose); else just before the next word (the gap itself counts as
    a pause when it is 80 ms or longer), or its middle when it is shorter."""
    g0, g1 = gap
    over = [(a, b) for a, b in pauses if a <= g1 + BOUNDARY_TOLERANCE and b >= g0 - BOUNDARY_TOLERANCE]
    if over:
        a, b = max(over, key=lambda p: min(p[1], g1) - max(p[0], g0))
        lo, hi = max(a, g0 - BOUNDARY_TOLERANCE), min(b, g1 + BOUNDARY_TOLERANCE)
        return max(lo, min(hi, b - CUT_LEAD)), None
    if g1 - g0 >= GAP_AS_PAUSE:
        return g1 - min(CUT_LEAD, (g1 - g0) / 2), (g0, g1)
    return (g0 + g1) / 2, None


def _boundary(
    prev_toks: list[int],
    toks: list[int],
    heard_of: dict[int, int],
    heard_words: list[dict[str, Any]],
    times: list[float],
    gaps: list[tuple[float, float]],
    pauses: list[tuple[float, float]],
) -> tuple[float, tuple[float, float] | None] | None:
    """The cut between two sentences, from the heard words: the gaps between the last matched word of the earlier
    sentence and the first matched word of the next are the only places it may go (fix 22: a breath pause inside
    a sentence took the cut). Among them, one with a detected pause wins, else the longest. None when the words
    could not be placed (the old rule is used then)."""
    if not gaps:
        return None
    starts = [float(w.get("s", 0.0)) for w in heard_words]
    ha = max((heard_of[t] for t in prev_toks if t in heard_of), default=None)
    hb = min((heard_of[t] for t in toks if t in heard_of), default=None)
    if hb is None and toks:  # the next sentence's first word, by its estimated time
        hb = min(len(heard_words) - 1, bisect.bisect_left(starts, times[toks[0]] - 0.05))
    if ha is None and prev_toks:
        ha = max(0, bisect.bisect_right(starts, times[prev_toks[-1]]) - 1)
    if ha is None or hb is None:
        return None
    if hb <= ha:
        hb = ha + 1
    lo, hi = ha, min(hb - 1, len(gaps) - 1)
    if hi - lo > MAX_GAP_CHOICES:  # unmatched words in between: keep to the gaps nearest the next sentence
        lo = hi - MAX_GAP_CHOICES
    cands = list(range(max(0, lo), hi + 1))
    if not cands:
        return None

    guess = times[toks[0]] if toks else gaps[hi][1]

    def score(k: int) -> tuple[int, int, int, float, float]:
        g0, g1 = gaps[k]
        has_pause = any(a <= g1 + BOUNDARY_TOLERANCE and b >= g0 - BOUNDARY_TOLERANCE for a, b in pauses)
        # Then a real gap, then a heard word that ends a sentence (. ? !), then the longer gap, then the gap nearest
        # where the next sentence was expected (words in between that matched nothing may belong to either side).
        ends = str(heard_words[k].get("w", "")).rstrip().endswith((".", "?", "!", "।"))
        return (1 if has_pause else 0, 1 if g1 - g0 >= GAP_AS_PAUSE else 0, 1 if ends else 0, round(g1 - g0, 2), -abs(g1 - guess))

    best = max(cands, key=score)
    return _cut_in_gap(gaps[best], pauses)


def _merge_pauses(pauses: list[tuple[float, float]]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for a, b in sorted((round(float(a), 3), round(float(b), 3)) for a, b in pauses):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def in_pause(t: float, pauses: list[tuple[float, float]]) -> bool:
    """Same rule as the scene plan check in the app: the cut lies inside a pause (±0.05 s)."""
    return any(a - PAUSE_TOLERANCE <= t <= b + PAUSE_TOLERANCE for a, b in pauses)


def _needs(token_counts: list[int], duration: float) -> list[float]:
    """The least time each sentence may have: about 0.15 s a word, at least 0.5 s, at most 3 s; shrunk evenly
    when the voiceover is too short for all of them."""
    needs = [min(MAX_NEED, max(MIN_NEED, NEED_PER_TOKEN * n)) for n in token_counts]
    total = sum(needs)
    room = duration * 0.9
    if total > room > 0:
        needs = [n * room / total for n in needs]
    return needs


def _cuts_between(lo: float, hi: float, pauses: list[tuple[float, float]]) -> list[float]:
    """Cut points (as snap() makes them) of the pauses whose cut lies in lo…hi."""
    return [c for c in (max(a, b - CUT_LEAD) for a, b in pauses) if lo - 1e-9 <= c <= hi + 1e-9]


def _give_room(starts: list[float], needs: list[float], pauses: list[tuple[float, float]], duration: float, fixed: set[int]) -> list[float]:
    """No sentence is left (almost) without time: where one is shorter than it needs, the next cut moves later to
    the first pause that gives it room (or by just enough), and from the end back the same the other way.
    Hand-set cuts (overrides) never move."""
    out = list(starts)
    n = len(out)
    for i in range(1, n):  # forward: sentence i-1 gets its room
        if i in fixed or out[i] - out[i - 1] >= needs[i - 1] - 1e-9:
            continue
        lo = out[i - 1] + needs[i - 1]
        hi = (out[i + 1] if i + 1 < n else duration) - needs[i]
        cuts = _cuts_between(lo, hi, pauses)
        out[i] = round(cuts[0] if cuts else lo, 3)
    for i in range(n - 1, 0, -1):  # backward: sentence i gets its room before the next cut (or the end)
        if i in fixed:
            continue
        end = out[i + 1] if i + 1 < n else duration
        if end - out[i] >= needs[i] - 1e-9:
            continue
        hi = end - needs[i]
        lo = out[i - 1] + needs[i - 1]
        cuts = _cuts_between(lo, hi, pauses)
        out[i] = round(cuts[-1] if cuts else max(out[i - 1] + MIN_SENTENCE, hi), 3)
    return out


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
    if lang != "en-US":
        # Loanwords: the script writes "ஸ்டாக்", the speech check writes "stock" — the same word.
        s_names, h_names = cross_script(s_names, h_names)

    sm = difflib.SequenceMatcher(None, s_names, h_names, autojunk=False)
    anchors: dict[int, float] = {}
    anchor_heard: dict[int, int] = {}
    for b in sm.get_matching_blocks():
        if b.size >= MIN_ANCHOR:
            for k in range(b.size):
                anchors[b.a + k] = h_times[b.b + k]
                anchor_heard[b.a + k] = b.b + k
    times = _fit_to_speech(interpolate(len(s_names), anchors), anchors, heard_words)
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

    # Sentence starts: each cut goes in the gap between the last word of one sentence and the first word of the
    # next (inside a detected pause there when there is one), never among a sentence's own words; overrides win.
    ov = {int(k): float(v) for k, v in (overrides or {}).items() if str(k).lstrip("-").isdigit()}
    gaps = _word_gaps(heard_words)
    heard_of = {t: h_src[anchor_heard[t]] for t in anchor_heard}
    starts: list[float] = []
    used_gaps: list[tuple[float, float]] = []
    last_t = 0.0
    for si in range(len(sents)):
        toks = sent_tokens.get(si)
        raw = times[toks[0]] if toks else last_t
        last_t = raw
        if si == 0:
            cut = 0.0
        elif si in ov:
            cut = ov[si]
        else:
            prev_toks = sent_tokens.get(si - 1, [])
            found = _boundary(prev_toks, toks or [], heard_of, heard_words, times, gaps, pause_list)
            if found is None:
                cut, _ok = snap(raw, pause_list)
            else:
                cut, gap = found
                if gap is not None:
                    used_gaps.append(gap)
        if starts:
            cut = max(cut, starts[-1] + MIN_SENTENCE)
        cut = min(cut, max(0.0, duration - MIN_SENTENCE * (len(sents) - si)))
        starts.append(round(cut, 3))
    needs = _needs([len(sent_tokens.get(si, [])) for si in range(len(sents))], duration)
    room_gaps = [g for g in gaps if g[1] - g[0] >= GAP_AS_PAUSE]
    starts = _give_room(starts, needs, sorted(pause_list + room_gaps), duration, set(ov))
    for t in starts[1:]:
        if not in_pause(t, pause_list):
            used_gaps += [g for g in room_gaps if g[0] - PAUSE_TOLERANCE <= t <= g[1] + PAUSE_TOLERANCE]
    pause_list = _merge_pauses(pause_list + used_gaps)
    snapped = [si == 0 or si in ov or in_pause(t, pause_list) for si, t in enumerate(starts)]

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
    return Alignment(sentences, match_percent, runs, chapters, words_out, heard_percent, pause_list)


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
