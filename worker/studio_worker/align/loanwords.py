"""Tamil-script loanwords and their Latin spelling count as the same word (live Tamil sample, 11/12/2026).

A Tamil script writes English words in Tamil letters ("சாஃப்ட்வேர்", "ஸ்டாக்", "ஜிஎஸ்டி") while the speech check
writes what it heard in English letters ("software", "stock", "GST"). Both are turned into a rough sound key:
the Tamil word is romanised, both are reduced to their consonant sounds with the pairs Tamil does not tell apart
merged (k/g, t/d, p/b/f, s/sh/ch, v/w), vowels dropped. When a Tamil word's key equals the key of a Latin word
on either side, both become the same token, so the aligner and the script-match check see one word.

Tamil words with no Latin partner only get a light clean-up (long and short vowels and doubled letters merged),
so two spellings of the same Tamil word the speech check might write still match.
"""

from __future__ import annotations

import re
import unicodedata

_VOWELS = {
    "அ": "a", "ஆ": "aa", "இ": "i", "ஈ": "ii", "உ": "u", "ஊ": "uu",
    "எ": "e", "ஏ": "ee", "ஐ": "ai", "ஒ": "o", "ஓ": "oo", "ஔ": "au",
}
_CONSONANTS = {
    "க": "k", "ங": "ng", "ச": "s", "ஞ": "ny", "ட": "t", "ண": "n", "த": "t", "ந": "n", "ப": "p", "ம": "m",
    "ய": "y", "ர": "r", "ல": "l", "வ": "v", "ழ": "l", "ள": "l", "ற": "r", "ன": "n",
    "ஜ": "j", "ஷ": "s", "ஸ": "s", "ஹ": "h",
}
_SIGNS = {
    "ா": "aa", "ி": "i", "ீ": "ii", "ு": "u", "ூ": "uu", "ெ": "e", "ே": "ee", "ை": "ai",
    "ொ": "o", "ோ": "oo", "ௌ": "au", "ௗ": "u",
}
_VIRAMA = "்"
_AYTHAM = "ஃ"
# How Indian English says each letter, for initialisms such as GST ("ji es ti").
_LETTER_NAMES = {
    "a": "e", "b": "bi", "c": "si", "d": "di", "e": "i", "f": "ef", "g": "ji", "h": "ech", "i": "ai", "j": "je",
    "k": "ke", "l": "el", "m": "em", "n": "en", "o": "o", "p": "pi", "q": "kyu", "r": "ar", "s": "es", "t": "ti",
    "u": "yu", "v": "vi", "w": "tapilyu", "x": "eks", "y": "vai", "z": "set",
}
_INITIALS = re.compile(r"^(?:[A-Z]\.?){2,4}$")
MIN_KEY = 2  # a whole-word sound key must have at least two consonants to stand for a loanword
MIN_PREFIX = 3  # "சாஃப்ட்வேரில்" (software + in): the loanword key followed by a short Tamil ending


def is_tamil(ch: str) -> bool:
    return "஀" <= ch <= "௿"


def is_latin_token(tok: str) -> bool:
    letters = [ch for ch in tok if ch.isalpha()]
    return bool(letters) and all(ch.isascii() or "LATIN" in unicodedata.name(ch, "") for ch in letters)


def spell_initials(word: str) -> str | None:
    """'GST' → 'jiesti' (one token, as the Tamil script writes it as one word). None for ordinary words."""
    if not _INITIALS.match(word):
        return None
    return "".join(_LETTER_NAMES[ch.lower()] for ch in word if ch.isalpha())


def romanise(tok: str) -> str:
    """Tamil letters → plain Latin letters (Latin letters and digits pass through, lower-cased)."""
    out: list[str] = []
    i = 0
    n = len(tok)
    while i < n:
        ch = tok[i]
        if ch == _AYTHAM:
            nxt = tok[i + 1] if i + 1 < n else ""
            out.append("f" if nxt == "ப" else "z" if nxt == "ஜ" else "h")
            i += 2 if nxt in ("ப", "ஜ") else 1
            sign = tok[i] if i < n else ""
            if sign == _VIRAMA:
                i += 1
            elif sign in _SIGNS:
                out.append(_SIGNS[sign])
                i += 1
            elif nxt in ("ப", "ஜ"):
                out.append("a")
            continue
        if ch in _CONSONANTS:
            out.append(_CONSONANTS[ch])
            sign = tok[i + 1] if i + 1 < n else ""
            if sign == _VIRAMA:
                i += 2
            elif sign in _SIGNS:
                out.append(_SIGNS[sign])
                i += 2
            else:
                out.append("a")
                i += 1
            continue
        if ch in _VOWELS:
            out.append(_VOWELS[ch])
        elif ch in _SIGNS:
            out.append(_SIGNS[ch])
        elif not is_tamil(ch):
            out.append(ch.lower())
        i += 1
    return "".join(out)


_DIGRAPHS = [
    ("tion", "san"), ("sion", "san"), ("ph", "f"), ("wh", "w"), ("ck", "k"), ("qu", "kv"),
    ("sh", "s"), ("ch", "s"), ("th", "t"), ("dh", "t"), ("kh", "k"), ("gh", "k"), ("bh", "b"), ("ng", "nk"),
]
_SINGLE = str.maketrans({"x": "ks", "z": "s", "d": "t", "b": "p", "f": "p", "w": "v", "q": "k"})


def sound_key(roman: str) -> str:
    """Consonant sounds only, with the pairs Tamil does not tell apart merged: 'software' and 'saaftveer' → 'sptvr'."""
    s = "".join(ch for ch in roman.lower() if "a" <= ch <= "z")
    for a, b in _DIGRAPHS:
        s = s.replace(a, b)
    s = re.sub(r"c(?=[eiy])", "s", s).replace("c", "k")
    s = re.sub(r"g(?=[eiy])", "j", s).replace("g", "k")
    s = s.translate(_SINGLE)
    s = re.sub(r"[aeiouyh]", "", s)
    return re.sub(r"(.)\1+", r"\1", s)


def _soft(roman: str) -> str:
    """Light clean-up for Tamil words: long vowels as short, doubled letters as single."""
    s = re.sub(r"([aeiou])\1", r"\1", roman)
    return re.sub(r"([^aeiou])\1+", r"\1", s)


def _latin_keys(tokens: list[str]) -> set[str]:
    keys: set[str] = set()
    for t in tokens:
        if is_latin_token(t):
            k = sound_key(t)
            if len(k) >= MIN_KEY:
                keys.add(k)
    return keys


def _canon(tok: str, keys: set[str]) -> str:
    has_tamil = any(is_tamil(ch) for ch in tok)
    if not has_tamil:
        if is_latin_token(tok):
            k = sound_key(tok)
            return f"≈{k}" if len(k) >= MIN_KEY else tok
        return tok
    roman = romanise(tok)
    k = sound_key(roman)
    if len(k) >= MIN_KEY and k in keys:
        return f"≈{k}"
    for cut in (1, 2):  # a Tamil ending on a loanword: -il, -ai, -ukku …
        p = k[:-cut]
        if len(p) >= MIN_PREFIX and p in keys:
            return f"≈{p}"
    return f"~{_soft(roman)}"


def cross_script(a: list[str], b: list[str]) -> tuple[list[str], list[str]]:
    """Both token lists rewritten so a Tamil-script loanword and its Latin spelling are the same token.

    Each token maps the same way whichever list it is in, so equal words stay equal."""
    keys = _latin_keys(a) | _latin_keys(b)
    return [_canon(t, keys) for t in a], [_canon(t, keys) for t in b]
