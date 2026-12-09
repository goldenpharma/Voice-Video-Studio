import { describe, expect, it } from "vitest";
import { checkIssues, fileStem, recheckIssues, splitInParts, tidyTranscript, wordCount } from "@/lib/transcript-core";

describe("transcript helpers", () => {
  it("finds web addresses and placeholders like the worker", () => {
    expect(checkIssues("See https://x.com/a and TBD ???").map((i) => i.kind)).toEqual(["check", "check", "check"]);
    expect(checkIssues("All clean.")).toEqual([]);
  });

  it("keeps fixed items and re-checks the rest", () => {
    const out = recheckIssues(
      [
        { kind: "fixed", text: "UK spelling fixed" },
        { kind: "check", text: "old" },
      ],
      "No problems now.",
    );
    expect(out).toEqual([{ kind: "fixed", text: "UK spelling fixed" }]);
  });

  it("splits into three parts at sentence ends that join back to the whole", () => {
    const text = Array.from({ length: 12 }, (_, k) => `Sentence number ${k + 1} is here.`).join(" ");
    const parts = splitInParts(text, 3);
    expect(parts).toHaveLength(3);
    for (const p of parts) expect(p.endsWith(".")).toBe(true);
    expect(parts.join(" ")).toBe(text);
    const lens = parts.map((p) => p.length);
    expect(Math.max(...lens) - Math.min(...lens)).toBeLessThan(text.length / 4);
  });

  it("gives one part for a short text", () => {
    expect(splitInParts("Just one.", 3)).toEqual(["Just one."]);
    expect(splitInParts("", 3)).toEqual([]);
  });

  it("tidies spaces, counts words and makes file names", () => {
    expect(tidyTranscript("  Hello ,  world .\n\nNext")).toBe("Hello, world. Next");
    expect(wordCount("a b  c")).toBe(3);
    expect(fileStem("Every DEAD Phone — Explained!")).toBe("every-dead-phone-explained");
    expect(fileStem("தமிழ்")).toBe("video");
  });
});
