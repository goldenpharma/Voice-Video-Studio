import { describe, expect, it } from "vitest";
import {
  buildDescription,
  chapterLine,
  chapterRuleLine,
  chaptersOnEdit,
  checkDescription,
  checkHook,
  checkPackChapters,
  checkTags,
  cleanHashtags,
  footerParts,
  hashtagsFromTags,
  sourcesLine,
  spansFrom,
  tagString,
  tagsLength,
} from "@/lib/upload/description";
import { validateChapters } from "@/lib/timings-core";

const CH = spansFrom(
  [
    { title: "The launch", t0: 0 },
    { title: "Why it failed", t0: 74.4 },
    { title: "What came next", t0: 301 },
  ],
  540,
);

describe("description layout (upload skill)", () => {
  it("hook, chapters, call to action + subscribe, sources + credits, hashtags — blank line between blocks", () => {
    const d = buildDescription({
      hook: "The phone everyone wanted.\nThen the network vanished overnight.",
      chapters: CH,
      cta: "Which dead phone should be next? Tell me below.",
      subscribeLine: "Subscribe for a new failed gadget every week.",
      sourcesLine: sourcesLine(["https://example.com/a", "not a link", "https://example.com/b"]),
      creditsLine: "Image credits: Nokia N-Gage — Jane Doe, CC BY-SA 4.0",
      hashtags: ["dead phones", "#Tech", "history", "extra"],
    });
    expect(d).toBe(
      [
        "The phone everyone wanted.",
        "Then the network vanished overnight.",
        "",
        "0:00 The launch",
        "1:14 Why it failed",
        "5:01 What came next",
        "",
        "Which dead phone should be next? Tell me below.",
        "Subscribe for a new failed gadget every week.",
        "",
        "Sources: https://example.com/a · https://example.com/b",
        "Image credits: Nokia N-Gage — Jane Doe, CC BY-SA 4.0",
        "",
        "#DeadPhones #Tech #history",
      ].join("\n"),
    );
  });

  it("leaves empty blocks out without double blank lines", () => {
    const d = buildDescription({ hook: "One line.", chapters: CH, cta: "", subscribeLine: "", sourcesLine: "", creditsLine: "", hashtags: [] });
    expect(d).toBe("One line.\n\n0:00 The launch\n1:14 Why it failed\n5:01 What came next");
    expect(d).not.toMatch(/\n\n\n/);
  });

  it("chapter lines use m:ss, or h:mm:ss over an hour", () => {
    expect(chapterLine({ title: "  Intro  ", t0: 0 })).toBe("0:00 Intro");
    expect(chapterLine({ title: "Late", t0: 3725.9 })).toBe("1:02:05 Late");
  });

  it("refuses more than 5,000 characters and angle brackets", () => {
    expect(checkDescription("x".repeat(5000)).ok).toBe(true);
    const long = checkDescription("x".repeat(5001));
    expect(long.ok).toBe(false);
    expect(long.problems[0]).toContain("5,001");
    expect(checkDescription("a <b> c").problems[0]).toContain("< or >");
  });

  it("hook: at most two lines and 200 characters, and not empty", () => {
    expect(checkHook("Line one.\nLine two.").ok).toBe(true);
    expect(checkHook("").ok).toBe(false);
    expect(checkHook("a\nb\nc").problems[0]).toContain("2 lines");
    expect(checkHook("x".repeat(201)).problems[0]).toContain("201");
  });

  it("footer: first line is the call to action, the rest the subscribe line", () => {
    expect(footerParts("Tell me below.\nSubscribe for more.\n\nNew video every Friday.")).toEqual({ cta: "Tell me below.", subscribeLine: "Subscribe for more. New video every Friday." });
    expect(footerParts("")).toEqual({ cta: "", subscribeLine: "" });
  });

  it("hashtags: up to 3, from the channel's tags, no repeats", () => {
    expect(hashtagsFromTags(["dead phones", "Dead Phones", "nokia", "tech history", "extra"])).toEqual(["#DeadPhones", "#nokia", "#TechHistory"]);
    expect(cleanHashtags(["##", "!!"])).toEqual([]);
  });
});

describe("chapters (rule 12)", () => {
  it("first is 0:00, at least three, each at least 10 seconds", () => {
    expect(checkPackChapters(CH).ok).toBe(true);
    expect(chapterRuleLine(CH)).toEqual({ ok: true, line: "3 chapters · first is 0:00 · shortest 1:14 — OK" });
    const late = spansFrom([{ title: "A", t0: 2 }, { title: "B", t0: 40 }, { title: "C", t0: 80 }], 120);
    expect(validateChapters(late).problems).toContain("The first chapter must start at 0:00.");
    const two = spansFrom([{ title: "A", t0: 0 }, { title: "B", t0: 40 }], 120);
    expect(validateChapters(two).problems).toContain("YouTube needs at least 3 chapters.");
    const short = spansFrom([{ title: "A", t0: 0 }, { title: "B", t0: 40 }, { title: "C", t0: 49.5 }, { title: "D", t0: 80 }], 120);
    const r = chapterRuleLine(short);
    expect(r.ok).toBe(false);
    expect(r.line).toContain("shortest 0:09");
    expect(r.line).toContain("under 10 seconds");
  });

  it("chapter titles longer than 60 characters fail", () => {
    const c = spansFrom([{ title: "x".repeat(61), t0: 0 }, { title: "B", t0: 40 }, { title: "C", t0: 80 }], 120);
    const r = checkPackChapters(c);
    expect(r.ok).toBe(false);
    expect(r.longTitles).toHaveLength(1);
  });

  it("an Edit-by-text version moves the starts onto its own clock", () => {
    // 10 words, one per second; words 3–5 cut (about 3 s out of the middle).
    const words = Array.from({ length: 10 }, (_, i) => ({ w: `w${i}`, s: i + 0.1, e: i + 0.8 }));
    const pauses = Array.from({ length: 9 }, (_, i) => ({ i, s: i + 0.8, e: i + 1.1 }));
    const out = chaptersOnEdit(
      [
        { title: "A", t0: 0 },
        { title: "B", t0: 4.1 },
        { title: "C", t0: 8.1 },
      ],
      { words, pauses, duration: 10, state: { cut: [[3, 5]] } },
    )!;
    expect(out[0]!.t0).toBe(0);
    // B started inside the cut, so it moves to the next kept moment (where word 6 now sits).
    expect(out[1]!.t0).toBeGreaterThan(2.5);
    expect(out[1]!.t0).toBeLessThan(3.5);
    expect(out[2]!.t0).toBeCloseTo(8.1 - 3, 0);
    expect(out[2]!.seconds).toBeGreaterThan(1);
    expect(chaptersOnEdit([{ title: "A", t0: 0 }], { words: [], pauses: [], duration: 10, state: {} })).toBeNull();
  });
});

describe("tags", () => {
  const ten = ["dead phones", "nokia", "iden", "cingular", "tech history", "failed gadgets", "phones", "mobile", "retro tech", "2000s"];

  it("8–12 tags", () => {
    expect(checkTags(ten).ok).toBe(true);
    expect(checkTags(ten.slice(0, 7)).problems[0]).toContain("Add 1 more tag");
    expect(checkTags([...ten, "a", "b", "c"]).problems[0]).toContain("Remove 1 tag");
  });

  it("one comma-separated string ending with a comma", () => {
    const s = tagString(ten);
    expect(s.endsWith(",")).toBe(true);
    expect(s.split(",").filter((x) => x.trim())).toHaveLength(10);
    expect(tagString(["a,b", "A,B", "  c  "])).toBe("a b, c,");
    expect(tagString([])).toBe("");
  });

  it("the 500-character limit counts commas and the quotes YouTube adds to tags with spaces", () => {
    expect(tagsLength(["ab", "c d"])).toBe(2 + 1 + 3 + 2);
    const big = Array.from({ length: 10 }, (_, i) => `${"x".repeat(50)}${i}`);
    expect(tagsLength(big)).toBe(10 * 51 + 9);
    expect(checkTags(big).problems.join(" ")).toContain("under 500");
    expect(checkTags(big.map((t, i) => `${t.slice(0, 30)}${i}`)).ok).toBe(true);
  });
});
