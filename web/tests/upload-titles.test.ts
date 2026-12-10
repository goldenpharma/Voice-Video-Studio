import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkTitles, mustWords, similarity, titlesReady, ukSpellings } from "@/lib/upload/titles";

const root = path.resolve(__dirname, "../..");
const RULES = { maxChars: 90, mustInclude: ["Carrier"] };

describe("title validator", () => {
  it("the web copy of the UK→US list matches the shared one", () => {
    expect(JSON.parse(readFileSync(path.join(root, "web/src/lib/shared/uk-us.json"), "utf8"))).toEqual(JSON.parse(readFileSync(path.join(root, "shared/uk-us.json"), "utf8")));
  });

  it("length: over the channel's limit is red, at the limit is fine", () => {
    const at = "Carrier " + "x".repeat(82);
    const [a, b] = checkTitles(
      [
        { slot: "A", title: at },
        { slot: "B", title: at + "y" },
        { slot: "C", title: "The Carrier That Vanished" },
      ],
      RULES,
    );
    expect(a!.length).toBe(90);
    expect(a!.ok).toBe(true);
    expect(b!.ok).toBe(false);
    expect(b!.problems[0]).toBe("91 characters — keep it to 90.");
  });

  it("must-include words (channel + this video), case ignored", () => {
    expect(mustWords(["Explained"], ["carrier", "EXPLAINED", " "])).toEqual(["Explained", "carrier"]);
    const [a] = checkTitles([{ slot: "A", title: "Every FAILED Phone" }], RULES);
    expect(a!.problems).toContain("Title must include 'Carrier'.");
    const [ok] = checkTitles([{ slot: "A", title: "the CARRIER story" }], RULES);
    expect(ok!.ok).toBe(true);
  });

  it("UK spellings are flagged with the US spelling", () => {
    expect(ukSpellings("My Favourite Colour, colour again")).toEqual([
      { uk: "favourite", us: "favorite" },
      { uk: "colour", us: "color" },
    ]);
    const [a] = checkTitles([{ slot: "A", title: "The Carrier Nobody Could Analyse" }], RULES);
    expect(a!.problems).toContain("Use US spelling: 'analyse' → 'analyze'.");
  });

  it("content rules name the word", () => {
    const [a] = checkTitles([{ slot: "A", title: "The Carrier That Bet on a Casino" }], RULES);
    expect(a!.ok).toBe(false);
    expect(a!.problems.join(" ")).toContain("'Casino'");
  });

  it("two titles more than 80% alike are a warning, not a problem", () => {
    expect(similarity("Every FAILED Carrier Explained", "Every Failed Carrier, Explained!")).toBe(1);
    expect(similarity("abc", "")).toBe(0);
    const checks = checkTitles(
      [
        { slot: "A", title: "Every FAILED Carrier Explained in 12 Minutes" },
        { slot: "B", title: "Every FAILED Carrier Explained in 10 Minutes" },
        { slot: "C", title: "Why This Carrier Shut Down Overnight" },
      ],
      RULES,
    );
    expect(checks[1]!.warnings).toEqual(["B is almost the same as A. A/B tests need clearly different titles."]);
    expect(checks[1]!.ok).toBe(true);
    expect(checks[2]!.warnings).toEqual([]);
    expect(titlesReady(checks, "A")).toBe(true);
    expect(titlesReady(checks, null)).toBe(false);
    expect(titlesReady(checkTitles([{ slot: "A", title: "Carrier" }], RULES), "A")).toBe(false);
  });
});
