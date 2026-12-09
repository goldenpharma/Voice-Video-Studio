import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contentHitsByLine, findContentHits, mentionsSentence } from "@/lib/content-rules";

describe("content rules", () => {
  it("web copy is the same as shared/content-rules.json", () => {
    const root = path.resolve(__dirname, "../..");
    const shared = JSON.parse(readFileSync(path.join(root, "shared/content-rules.json"), "utf8"));
    const web = JSON.parse(readFileSync(path.join(root, "web/src/lib/shared/content-rules.json"), "utf8"));
    expect(web).toEqual(shared);
  });

  it("finds each category, whole word and any case", () => {
    const labels = (t: string) => findContentHits(t).map((h) => h.label);
    expect(labels("The CASINO opened.")).toEqual(["gambling"]);
    expect(labels("He drank Beer.")).toEqual(["alcohol"]);
    expect(labels("A dating app crashed.")).toEqual(["dating"]);
    expect(labels("Her horoscope said so.")).toEqual(["magic or fortune telling"]);
    expect(labels("They bowed to the idol.")).toEqual(["idol stories"]);
    expect(labels("A bikini ad.")).toEqual(["immodest images"]);
    expect(labels("Pay with a credit card.")).toEqual(["riba (interest-based) products"]);
  });

  it("does not match inside other words", () => {
    expect(findContentHits("The alphabet, betterment, winery-free capacitor and Rumania.")).toEqual([]);
    expect(findContentHits("Pokemon and idolized fans.")).toEqual([]);
    expect(findContentHits("I bet it worked.")).toEqual([]);
  });

  it("ignores allowed phrases such as spirit level and Magic Mouse", () => {
    expect(findContentHits("Use a spirit level.")).toEqual([]);
    expect(findContentHits("The Magic Mouse and the Magic Keyboard shipped.")).toEqual([]);
    expect(findContentHits("Carbon dating shows it, dating back to 1990.")).toEqual([]);
    expect(findContentHits("A credit card reader plugged into the phone.")).toEqual([]);
    // The plain word still counts outside the allowed phrase.
    expect(findContentHits("Magic Mouse is not magic.").map((h) => h.term)).toEqual(["magic"]);
  });

  it("matches phrases split by a hyphen or spaces", () => {
    expect(findContentHits("A fortune-telling booth").map((h) => h.label)).toEqual(["magic or fortune telling"]);
    expect(findContentHits("slot   machine").length).toBe(1);
  });

  it("groups hits per line and writes the plain sentence", () => {
    const lines = contentHitsByLine("Clean line.\nA casino with wine.\n\nAnother clean one.");
    expect(lines).toEqual([{ line: "A casino with wine.", lineIndex: 1, labels: ["gambling", "alcohol"], terms: ["casino", "wine"] }]);
    expect(mentionsSentence(lines[0]!.labels)).toBe("This line mentions gambling and alcohol.");
    expect(mentionsSentence(["gambling"])).toBe("This line mentions gambling.");
  });
});
