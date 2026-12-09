"""The clean transcript for YouTube Auto-sync (step 3) and the word fixes shared with the subtitle file.

Plain text, no timings: script paragraphs joined by single spaces (headings and stage directions left out),
UK spellings changed to US (always English, United States), the channel's brand spellings forced,
numbers kept as written in the script, double spaces and stray symbols removed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from .aligner import plain_script
from .uk_us_data import UK_US

_WORD = re.compile(r"[A-Za-z][A-Za-z'’]*[A-Za-z]|[A-Za-z]")
_STAGE = re.compile(r"\[[^\]\n]{0,80}\]|\{[^}\n]{0,80}\}")
_STRAY = re.compile(r"[*_~`|<>^]+")
_SPACES = re.compile(r"[ \t]+")
_URL = re.compile(r"\b(?:https?://|www\.)\S+", re.I)
_PLACEHOLDER = re.compile(r"\b(?:TODO|TBD|XXX+)\b|\?\?\?")


def _match_case(src: str, dst: str) -> str:
    if src.isupper() and len(src) > 1:
        return dst.upper()
    if src[:1].isupper():
        return dst[:1].upper() + dst[1:]
    return dst


def us_spelling(text: str, counts: dict[str, int] | None = None) -> str:
    """Changes every UK spelling in the list to its US form, keeping capitals."""

    def repl(m: re.Match[str]) -> str:
        w = m.group(0)
        us = UK_US.get(w.lower())
        if not us:
            return w
        if counts is not None:
            key = f"{w.lower()} → {us}"
            counts[key] = counts.get(key, 0) + 1
        return _match_case(w, us)

    return _WORD.sub(repl, text)


def _brand_pattern(term: str) -> re.Pattern[str] | None:
    letters = [c for c in term if c.isalnum()]
    if len(letters) < 2:
        return None
    body = r"['’\-. ]?".join(re.escape(c) for c in letters)
    return re.compile(rf"(?<![A-Za-z0-9]){body}(?![A-Za-z0-9])", re.I)


def force_brands(text: str, terms: list[str], counts: dict[str, int] | None = None) -> str:
    for term in terms:
        term = term.strip()
        pat = _brand_pattern(term)
        if not pat:
            continue

        def repl(m: re.Match[str], term: str = term) -> str:
            if m.group(0) != term and counts is not None:
                key = f"{m.group(0)} → {term}"
                counts[key] = counts.get(key, 0) + 1
            return term

        text = pat.sub(repl, text)
    return text


def fix_word(word: str, terms: list[str]) -> str:
    """One subtitle word with the same fixes as the transcript (US spelling, brand spelling, no stray symbols)."""
    return force_brands(us_spelling(_STRAY.sub("", word)), terms)


@dataclass
class CleanTranscript:
    text: str
    issues: list[dict[str, Any]] = field(default_factory=list)

    @property
    def left(self) -> list[dict[str, Any]]:
        return [i for i in self.issues if i["kind"] == "check"]


def clean_transcript(script: str, brand_terms: list[str] | None = None) -> CleanTranscript:
    issues: list[dict[str, Any]] = []
    text = " ".join(p for p in plain_script(script).split("\n\n") if p.strip())
    stage = _STAGE.findall(text)
    if stage:
        text = _STAGE.sub(" ", text)
        issues.append({"kind": "fixed", "text": f"Left out {len(stage)} note{'s' if len(stage) != 1 else ''} in brackets (not spoken)."})
    stray = _STRAY.findall(text)
    if stray:
        text = _STRAY.sub("", text)
        issues.append({"kind": "fixed", "text": "Removed stray symbols (" + ", ".join(sorted(set("".join(stray)))) + ")."})
    spelling: dict[str, int] = {}
    text = us_spelling(text, spelling)
    for k, n in sorted(spelling.items()):
        issues.append({"kind": "fixed", "text": f"UK spelling fixed: {k}" + (f" ({n} times)" if n > 1 else "")})
    brands: dict[str, int] = {}
    text = force_brands(text, list(brand_terms or []), brands)
    for k, n in sorted(brands.items()):
        issues.append({"kind": "fixed", "text": f"Brand spelling fixed: {k}" + (f" ({n} times)" if n > 1 else "")})
    if re.search(r"\d", text):
        issues.append({"kind": "kept", "text": "Numbers kept as written in the script."})
    before = text
    text = _SPACES.sub(" ", text).replace(" ,", ",").replace(" .", ".").strip()
    if "  " in before:
        issues.append({"kind": "fixed", "text": "Removed double spaces."})
    for url in _URL.findall(text):
        issues.append({"kind": "check", "text": f"A web address is in the transcript: {url[:60]}. Check it is spoken like this."})
    for ph in _PLACEHOLDER.findall(text):
        issues.append({"kind": "check", "text": f"A placeholder is still in the script: {ph}. Replace it with the real words."})
    return CleanTranscript(text, issues)
