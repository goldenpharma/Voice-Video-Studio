"""Script → paragraphs → chunks. Mirrors web/src/lib/voice-chunking.ts; both read shared/voice-chunking-vectors.json.

Rules (phase 4 plan, "Chunking"): one chunk per paragraph (paragraphs are separated by a blank line);
a paragraph longer than the provider's limit is split at sentence ends; a single sentence longer than the
limit is split at the last comma or space before the limit.
"""

from __future__ import annotations

import re
from typing import TypedDict

_PARA_SPLIT = re.compile(r"\n[ \t]*\n+")
_SPACES = re.compile(r"\s+")
# A sentence ends at . ! ? … (or the Devanagari danda), plus any closing quotes/brackets, then whitespace.
_SENTENCE_END = re.compile(r"(?<=[.!?…।])[\"'”’)\]]*\s+")
# A full stop after these short words does not end a sentence ("Mr. Smith", "vs. Nokia").
ABBREVIATIONS = frozenset({"mr", "mrs", "ms", "dr", "st", "jr", "sr", "vs", "etc", "no", "inc", "ltd", "co", "prof", "e.g", "i.e"})
_LAST_WORD = re.compile(r"([A-Za-z.]+)\.$")


class Chunk(TypedDict):
    idx: int
    paragraph: int
    text: str


def split_paragraphs(script: str) -> list[str]:
    text = script.replace("\r\n", "\n").replace("\r", "\n")
    out: list[str] = []
    for block in _PARA_SPLIT.split(text):
        clean = _SPACES.sub(" ", block).strip()
        if clean:
            out.append(clean)
    return out


def split_sentences(paragraph: str) -> list[str]:
    parts: list[str] = []
    start = 0
    for m in _SENTENCE_END.finditer(paragraph):
        word = _LAST_WORD.search(paragraph[start : m.start()])
        if word and word.group(1).lower() in ABBREVIATIONS:
            continue
        piece = paragraph[start : m.end()].strip()
        if piece:
            parts.append(piece)
        start = m.end()
    tail = paragraph[start:].strip()
    if tail:
        parts.append(tail)
    return parts


def _hard_split(sentence: str, max_chars: int) -> list[str]:
    out: list[str] = []
    rest = sentence.strip()
    while len(rest) > max_chars:
        window = rest[: max_chars + 1]
        cut = max(window.rfind(", "), window.rfind("; "))
        if cut > max_chars // 3:
            cut += 1  # keep the comma with the first part
        else:
            cut = window.rfind(" ")
            if cut <= 0:
                cut = max_chars
        out.append(rest[:cut].strip())
        rest = rest[cut:].strip()
    if rest:
        out.append(rest)
    return out


def split_paragraph(paragraph: str, max_chars: int) -> list[str]:
    if len(paragraph) <= max_chars:
        return [paragraph]
    pieces: list[str] = []
    for sentence in split_sentences(paragraph):
        pieces.extend(_hard_split(sentence, max_chars) if len(sentence) > max_chars else [sentence])
    chunks: list[str] = []
    current = ""
    for piece in pieces:
        candidate = f"{current} {piece}" if current else piece
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                chunks.append(current)
            current = piece
    if current:
        chunks.append(current)
    return chunks


def chunk_script(script: str, max_chars: int) -> list[Chunk]:
    chunks: list[Chunk] = []
    for p, paragraph in enumerate(split_paragraphs(script)):
        for text in split_paragraph(paragraph, max_chars):
            chunks.append({"idx": len(chunks), "paragraph": p, "text": text})
    return chunks
