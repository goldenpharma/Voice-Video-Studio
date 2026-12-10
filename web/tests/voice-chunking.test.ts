import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { chunkScript, splitParagraph, splitSentences } from "@/lib/voice-chunking";

type Vectors = {
  chunk_script: { name: string; script: string; max_chars: number; chunks: { idx: number; paragraph: number; text: string }[] }[];
  split_sentences: { text: string; sentences: string[] }[];
};
const vectors = JSON.parse(readFileSync(path.resolve(__dirname, "../../shared/voice-chunking-vectors.json"), "utf8")) as Vectors;

describe("voice chunking (same answers as the worker)", () => {
  for (const c of vectors.chunk_script) {
    it(`chunks: ${c.name}`, () => {
      expect(chunkScript(c.script, c.max_chars)).toEqual(c.chunks);
    });
  }
  for (const c of vectors.split_sentences) {
    it(`sentences: ${c.text.slice(0, 24)}`, () => {
      expect(splitSentences(c.text)).toEqual(c.sentences);
    });
  }
  it("never makes a chunk over the limit", () => {
    const para = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const parts = splitParagraph(para, 120);
    expect(parts.every((p) => p.length <= 120)).toBe(true);
    expect(parts.join(" ")).toBe(para);
  });
});
