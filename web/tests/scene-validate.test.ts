import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadSpeller } from "@/lib/spell";
import { productTerms } from "@/lib/content-check";
import { blockingReason, onPause, onScreenTexts, spellingProblems, validatePlan, type SceneLike, type ValidateContext } from "@/lib/scenes/validate";

const root = path.resolve(__dirname, "../..");
const V = JSON.parse(readFileSync(path.join(root, "shared/scene-validate-vectors.json"), "utf8")) as {
  context: { look: "doodle"; duration: number; pauses: [number, number][]; ai_clip_cap: number; script: string; brand_terms: string[] };
  cases: { name: string; scenes: SceneLike[]; codes: string[] }[];
};
const CTX: ValidateContext = {
  look: V.context.look,
  duration: V.context.duration,
  pauses: V.context.pauses,
  aiClipCap: V.context.ai_clip_cap,
  script: V.context.script,
  brandTerms: V.context.brand_terms,
  products: productTerms(V.context.brand_terms, V.context.script),
};
const good = V.cases[0]!.scenes;

// The server loads the English dictionary before it checks a plan; so do these tests.
beforeAll(async () => {
  await loadSpeller();
});

describe("scene plan checks", () => {
  it.each(V.cases.map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const { issues } = validatePlan(c.scenes, CTX);
    expect(issues.map((i) => i.code).sort()).toEqual([...c.codes].sort());
  });

  it("checks strip for a clean plan", () => {
    const { checks, issues } = validatePlan(good, CTX);
    expect(checks.map((c) => c.text)).toEqual(["0 scenes longer than 12 s", "0 cuts off a pause", "AI clips 1 of 1 allowed", "Content check: clear"]);
    expect(blockingReason(issues)).toBeNull();
  });

  it("names the scenes in red items", () => {
    const long = V.cases.find((c) => c.name.startsWith("a still longer"))!;
    const { checks, issues } = validatePlan(long.scenes, CTX);
    expect(checks.find((c) => c.id === "long")).toMatchObject({ level: "red", text: "1 scene longer than 12 s", scenes: [5] });
    expect(blockingReason(issues)).toBe("Fix these first: Scene 5 is longer than 12 seconds. Split it.");
    const clips = validatePlan(V.cases.find((c) => c.name === "too many AI clips")!.scenes, CTX);
    expect(clips.checks.find((c) => c.id === "clips")).toMatchObject({ level: "red", text: "AI clips 2 of 1 allowed" });
    const pause = validatePlan(V.cases.find((c) => c.name === "a cut off a pause")!.scenes, CTX);
    expect(pause.issues.find((i) => i.code === "pause")!.text).toBe("Scene 2 does not start on a pause in the voice.");
  });

  it("a moving clip may run longer than 12 s; a still may not", () => {
    expect(validatePlan(good, CTX).issues.some((i) => i.code === "too_long")).toBe(false);
  });

  it("spelling is amber and does not block", () => {
    const { issues } = validatePlan(V.cases.find((c) => c.name === "a misspelled brand on screen")!.scenes, CTX);
    expect(issues).toEqual([expect.objectContaining({ code: "spelling", level: "amber", text: expect.stringContaining("IDen → iDEN") })]);
    expect(blockingReason(issues)).toBeNull();
    expect(spellingProblems(["The iden network"], "iDEN network", ["iDEN"])).toEqual(["iden → iDEN"]);
  });

  it("reads on-screen text out of every kind, not photo words or prompts", () => {
    expect(onScreenTexts({ layout: "left_right", items: [{ type: "text", text: "worst moment" }, { type: "sprite", name: "xmark" }], photo_query: "CRT monitor" })).toEqual(["worst moment"]);
    expect(onScreenTexts({ msgs: [{ who: "user", text: "Make a logo" }], head: "Run A" })).toEqual(["Make a logo", "Run A"]);
    expect(onScreenTexts({ points: [{ date: "2003", label: "Launch" }] })).toEqual(["2003", "Launch"]);
    expect(onPause(4.34, [[3.9, 4.3]])).toBe(true);
    expect(onPause(4.4, [[3.9, 4.3]])).toBe(false);
  });
});

describe("on-screen spelling uses an English dictionary (11/12/2026)", () => {
  it("does not flag ordinary words that are not in the script", async () => {
    const isWord = await loadSpeller();
    const said = "original handset Advance meant holding Side-talker Remove normal plan Smartphone boom";
    expect(spellingProblems([said], "A short script about phones.", [], isWord)).toEqual([]);
  });

  it("still flags real misspellings and brand names that are neither in the script nor in Brand spellings", async () => {
    const isWord = await loadSpeller();
    expect(spellingProblems(["The Nokia N-Gage was teh futre"], "A short script.", ["Nokia"], isWord)).toEqual(["N-Gage", "teh", "futre"]);
    expect(spellingProblems(["The Nokia N-Gage"], "A short script.", ["Nokia", "N-Gage"], isWord)).toEqual([]);
    expect(spellingProblems(["The nokia"], "", ["Nokia"], isWord)).toEqual(["nokia → Nokia"]);
  });

  it("Tamil words keep their vowel signs and are never judged by the English dictionary (live Tamil sample)", async () => {
    const isWord = await loadSpeller();
    const tamil = "ஒப்பந்தம் உடனடி ரகசியம் சம்பளம் பணம்";
    expect(spellingProblems([tamil], "இது ஒரு சோதனை.", [], isWord)).toEqual([]);
    // Mixed lines: the English words are still checked, the Tamil ones are not.
    expect(spellingProblems([`${tamil} teh stock`], "", [], isWord)).toEqual(["teh"]);
    // The words in the script are whole words, not fragments.
    expect(spellingProblems(["பணம் teh"], "பணம்", [], () => false)).toEqual(["teh"]);
  });

  it("before the dictionary has loaded, only brand capitals are checked", () => {
    expect(spellingProblems(["Totally ordinary wurds"], "", ["iDEN"], null)).toEqual([]);
  });
});
