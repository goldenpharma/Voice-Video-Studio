import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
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
