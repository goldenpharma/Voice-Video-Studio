/**
 * Script → paragraphs → chunks (pure; browser and server). Mirrors worker/studio_worker/voice/chunking.py;
 * both are checked against shared/voice-chunking-vectors.json.
 * One chunk per paragraph (blank line between paragraphs); a paragraph over the provider's limit is split at
 * sentence ends; a single sentence over the limit is split at the last comma or space before the limit.
 */

export type ScriptChunk = { idx: number; paragraph: number; text: string };

const PARA_SPLIT = /\n[ \t]*\n+/;
const SPACES = /\s+/g;
const SENTENCE_END = /(?<=[.!?…।])["'”’)\]]*\s+/g;
/** A full stop after these short words does not end a sentence ("Mr. Smith", "vs. Nokia"). */
const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "jr", "sr", "vs", "etc", "no", "inc", "ltd", "co", "prof", "e.g", "i.e"]);
const LAST_WORD = /([A-Za-z.]+)\.$/;

export function splitParagraphs(script: string): string[] {
  return script
    .replace(/\r\n?/g, "\n")
    .split(PARA_SPLIT)
    .map((b) => b.replace(SPACES, " ").trim())
    .filter(Boolean);
}

export function splitSentences(paragraph: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (const m of paragraph.matchAll(SENTENCE_END)) {
    const end = m.index! + m[0].length;
    const before = paragraph.slice(start, m.index!);
    // The lookbehind keeps the punctuation in `before` only up to the quote run; find the stop itself.
    const word = LAST_WORD.exec(before.replace(/["'”’)\]]+$/, ""));
    if (word && ABBREVIATIONS.has(word[1]!.toLowerCase())) continue;
    const piece = paragraph.slice(start, end).trim();
    if (piece) parts.push(piece);
    start = end;
  }
  const tail = paragraph.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function hardSplit(sentence: string, maxChars: number): string[] {
  const out: string[] = [];
  let rest = sentence.trim();
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars + 1);
    let cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    if (cut > Math.floor(maxChars / 3)) cut += 1;
    else {
      cut = window.lastIndexOf(" ");
      if (cut <= 0) cut = maxChars;
    }
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function splitParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];
  const pieces = splitSentences(paragraph).flatMap((s) => (s.length > maxChars ? hardSplit(s, maxChars) : [s]));
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const candidate = current ? `${current} ${piece}` : piece;
    if (candidate.length <= maxChars) current = candidate;
    else {
      if (current) chunks.push(current);
      current = piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function chunkScript(script: string, maxChars: number): ScriptChunk[] {
  const chunks: ScriptChunk[] = [];
  splitParagraphs(script).forEach((paragraph, p) => {
    for (const text of splitParagraph(paragraph, maxChars)) chunks.push({ idx: chunks.length, paragraph: p, text });
  });
  return chunks;
}
