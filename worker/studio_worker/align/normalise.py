"""Turns script text and heard words into the same plain word tokens, so the two can be matched.

Method from the owner's mobile-failure skill: lower case, numbers spoken out with num2words (years as years),
"&" said as "and", initialisms split into letters ("AT&T" → "a t and t", "U.S." → "u s"), hyphens as spaces.
Every token remembers which source word it came from, so times found for tokens map back to the script words.
A per-channel brand map (written form → how it is said) is applied to the script side only.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Iterable

from .loanwords import spell_initials

_SCALES = {"k": "thousand", "m": "million", "b": "billion", "bn": "billion", "t": "trillion"}
_SCALE_WORDS = {"thousand", "million", "billion", "trillion", "hundred"}
_CURRENCY = {"$": "dollars", "£": "pounds", "€": "euros", "₹": "rupees"}
_MONEY = re.compile(r"^([$£€₹])(\d[\d,]*(?:\.\d+)?)(k|m|bn|b|t)?$", re.I)
_DECADE = re.compile(r"^(?:'|’)?(\d{2}|\d{4})'?s$")
_ORDINAL = re.compile(r"^(\d+)(st|nd|rd|th)$", re.I)
_NUMBER = re.compile(r"^\d[\d,]*(?:\.\d+)?$")
_PERCENT = re.compile(r"^(\d[\d,]*(?:\.\d+)?)%$")
_NUM_SCALE = re.compile(r"^(\d[\d,]*(?:\.\d+)?)(k|m|bn|b|t)$", re.I)
# Letters joined by & or dots: AT&T, P&G, U.S., U.K.
_JOINED_INITIALS = re.compile(r"^(?:[A-Z]\.){2,}$|^[A-Z]{1,3}&[A-Z]{1,3}$")
# Short all-capital words said letter by letter: TV, LG, HTC, IBM (Assumed: up to 4 letters).
_SHORT_CAPS = re.compile(r"^[A-Z]{2,4}$")
_PUNCT_EDGE = re.compile(r"^[\"'“”‘’(\[{<«]+|[\"'“”‘’)\]}>».,;:!?…]+$")


def _num2words(value: float | int, to: str = "cardinal") -> str:
    try:
        from num2words import num2words  # type: ignore[import-not-found]
    except Exception:  # noqa: BLE001 - without it numbers stay as digits (both sides alike)
        return str(value)
    try:
        return str(num2words(value, to=to))
    except (ValueError, OverflowError, NotImplementedError, TypeError):
        return str(value)


def say_number(raw: str) -> str:
    """'2008' → 'two thousand and eight'; '1,500' → 'one thousand, five hundred'; '29.7' → 'twenty-nine point seven'."""
    t = raw.replace(",", "")
    if "." in t:
        return _num2words(float(t))
    n = int(t)
    if "," not in raw and len(t) == 4 and 1100 <= n <= 2099 and n % 1000 != 0:
        return _num2words(n, to="year")
    return _num2words(n)


def _plural(words: str) -> str:
    """'nineteen ninety' → 'nineteen nineties'."""
    if words.endswith("y"):
        return words[:-1] + "ies"
    return words + "s"


def _split_words(text: str) -> list[str]:
    return [w for w in re.split(r"[\s\-‐‑–—/]+", text) if w]


def _plain(text: str) -> list[str]:
    """Lower case; keep letters, marks (Tamil vowel signs) and digits; drop the rest."""
    out: list[str] = []
    for w in _split_words(text.lower()):
        w = w.replace("&", " and ")
        clean = "".join(ch for ch in w if ch.isspace() or unicodedata.category(ch)[0] in "LMN")
        out.extend(clean.split())
    return out


def word_tokens(word: str, lang: str = "en-US") -> list[str]:
    """One source word (no spaces) → its spoken tokens."""
    w = _PUNCT_EDGE.sub("", word.strip())
    w = _PUNCT_EDGE.sub("", w)
    if not w:
        return []
    # "U.S." loses its last dot to the punctuation strip; put it back for the initials check.
    if re.fullmatch(r"(?:[A-Z]\.)+[A-Z]", w):
        w += "."
    if lang != "en-US":
        # Initialisms are said letter by letter and a Tamil script writes them as one word: GST → "jiesti".
        spelt = spell_initials(w)
        return [spelt] if spelt else _plain(w)
    m = _MONEY.match(w)
    if m:
        scale = _SCALES.get((m.group(3) or "").lower())
        raw = m.group(2).replace(",", "")
        spoken = _num2words(float(raw)) if "." in raw else _num2words(int(raw))  # money is never a year
        return _plain(spoken) + ([scale] if scale else []) + [_CURRENCY[m.group(1)]]
    m = _NUM_SCALE.match(w)
    if m:
        return _plain(say_number(m.group(1))) + [_SCALES[m.group(2).lower()]]
    m = _PERCENT.match(w)
    if m:
        return _plain(say_number(m.group(1))) + ["percent"]
    m = _DECADE.match(w)
    if m:
        n = int(m.group(1))
        spoken = _num2words(n, to="year") if len(m.group(1)) == 4 else _num2words(n)
        return _plain(_plural(spoken))
    m = _ORDINAL.match(w)
    if m:
        return _plain(_num2words(int(m.group(1)), to="ordinal"))
    if _NUMBER.match(w):
        return _plain(say_number(w))
    if _JOINED_INITIALS.match(w):
        out: list[str] = []
        for ch in w:
            if ch == "&":
                out.append("and")
            elif ch.isalpha():
                out.append(ch.lower())
        return out
    if _SHORT_CAPS.match(w):
        return [ch.lower() for ch in w]
    # Digits glued to letters ("4G", "iPhone3") are split so the number is said.
    if re.search(r"\d", w) and re.search(r"[A-Za-z]", w):
        parts = re.findall(r"\d[\d,]*(?:\.\d+)?|[^\d]+", w)
        out = []
        for p in parts:
            out.extend(word_tokens(p, lang) if p[0].isdigit() else _plain(p))
        return out
    return _plain(w)


def tokenize(text: str, lang: str = "en-US", brand_map: dict[str, str] | None = None) -> list[tuple[str, int]]:
    """Text → [(token, source_word_index)]. Source words are the text split on whitespace."""
    words = text.split()
    return tokenize_words(words, lang, brand_map)


def _brand_lookup(brand_map: dict[str, str] | None) -> dict[str, str]:
    if not brand_map:
        return {}
    return {_PUNCT_EDGE.sub("", k).lower(): v for k, v in brand_map.items() if k.strip() and v.strip()}


def tokenize_words(words: Iterable[str], lang: str = "en-US", brand_map: dict[str, str] | None = None) -> list[tuple[str, int]]:
    brands = _brand_lookup(brand_map)
    word_list = list(words)
    per_word: list[list[str]] = []
    for word in word_list:
        key = _PUNCT_EDGE.sub("", word.strip()).lower()
        per_word.append(_plain(brands[key]) if key and key in brands else word_tokens(word, lang))
    # "$29.7 billion": the scale word is said before the currency, as in "$29.7B".
    for i in range(len(per_word) - 1):
        toks, nxt = per_word[i], per_word[i + 1]
        if toks and toks[-1] in _CURRENCY.values() and len(nxt) == 1 and nxt[0] in _SCALE_WORDS:
            per_word[i + 1] = [nxt[0], toks[-1]]
            per_word[i] = toks[:-1]
    return [(t, i) for i, toks in enumerate(per_word) for t in toks]


def normalise(text: str, lang: str = "en-US", brand_map: dict[str, str] | None = None) -> list[str]:
    """Text → tokens only."""
    return [t for t, _ in tokenize(text, lang, brand_map)]
