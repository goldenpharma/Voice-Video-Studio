/**
 * Auto video, Phase A3 (pure): the automatic scene plan check that stands in for STOP 1 in an automatic run (owner
 * rule G5). No server imports, so the stage and the tests share it. Manual videos keep the owner's STOP 1.
 *
 * A plan passes when:
 * - every script sentence is covered, in order (no sentence left out, none planned twice out of order);
 * - the scenes cover the whole voice with no gaps or overlaps;
 * - each scene's length is in the look's range (plan A7.2: 1.5–6 s doodle, 3–12 s other looks — `sceneSeconds`).
 *   Too long only counts when a pause inside the scene could cut it into two parts that both fit; moving scenes
 *   (clips, recordings) have no upper limit, the 12-second rule is for stills;
 * - no still picture stays on screen longer than 12 s, and every cut lands on a pause (rule 17, Phase 7 checks);
 * - the content check is clean and no AI scene shows a real product (rule 2: it must use a real photo);
 * - nothing else the Phase 7 checks mark red (`planIssues`: kinds filled in right, AI clips within the cap);
 * - the video has at least 3 chapters and every chapter has scenes.
 * There is no check of any kind for people, faces or animals (rule 1 removed by the owner).
 */
import { formatDuration } from "@/lib/format";
import { findProducts } from "@/lib/content-check";
import { AI_KINDS, MOVING_KINDS, sceneSeconds, type Look } from "@/lib/scenes/schema";
import { onScreenTexts, PAUSE_TOLERANCE, validatePlan, type Issue, type IssueCode, type ValidateContext } from "@/lib/scenes/validate";
import { cutPoints } from "@/lib/timings-core";
import { MIN_SCRIPT_CHAPTERS } from "@/lib/auto/voice-check-core";

/** At most this many problem lines go on the run page and into the re-plan hint. */
export const MAX_PROBLEM_LINES = 5;
/** A scene may be this much outside the look's range before it counts (rounding of cut times). */
export const LENGTH_SLACK = 0.05;

export type CheckScene = {
  idx: number;
  chapter_no: number;
  t0: number;
  t1: number;
  sentence_from: number;
  sentence_to: number;
  kind: string;
  description: string;
  spec: Record<string, unknown>;
  prompt: string | null;
};

export type SceneCheckFacts = ValidateContext & {
  scenes: CheckScene[];
  /** The timed sentences of the accepted voice (sentence numbers `i`, in time order). */
  sentences: { i: number; t0: number; t1: number }[];
  chapters: { no: number; title: string; t0: number; t1: number }[];
};

export type SceneVerdict = { pass: true; summary: string } | { pass: false; problems: string[] };

function at(t: number): string {
  return formatDuration(t);
}

function list(nums: number[], max = 4): string {
  const shown = nums.slice(0, max).join(", ");
  return nums.length > max ? `${shown} and ${nums.length - max} more` : shown;
}

function sceneWord(nums: number[]): string {
  return nums.length === 1 ? "Scene" : "Scenes";
}

/** "Scenes 3 (0:12), 7 (1:05)" — scene numbers with their start times, so the re-plan can find them. */
function where(nums: number[], byIdx: Map<number, CheckScene>, max = 4): string {
  const parts = nums.slice(0, max).map((n) => {
    const s = byIdx.get(n);
    return s ? `${n} (${at(s.t0)})` : String(n);
  });
  return `${sceneWord(nums)} ${parts.join(", ")}${nums.length > max ? ` and ${nums.length - max} more` : ""}`;
}

/** Every sentence covered once, in order. A sentence cut at a pause inside it may run across two scenes. */
export function sentenceProblem(scenes: CheckScene[], sentences: { i: number }[]): string | null {
  if (!sentences.length || !scenes.length) return null;
  const order = sentences.map((s) => s.i);
  const pos = new Map(order.map((i, k) => [i, k]));
  const sorted = [...scenes].sort((a, b) => a.t0 - b.t0);
  const missing: number[] = [];
  const backwards: number[] = [];
  let next = 0; // position of the first sentence not covered yet
  for (const s of sorted) {
    const from = pos.get(s.sentence_from);
    const to = pos.get(s.sentence_to);
    if (from === undefined || to === undefined || to < from) {
      backwards.push(s.idx);
      continue;
    }
    if (from < next - 1) backwards.push(s.idx);
    else if (from > next) for (let k = next; k < from; k++) missing.push(order[k]!);
    next = Math.max(next, to + 1);
  }
  for (let k = next; k < order.length; k++) missing.push(order[k]!);
  if (missing.length) {
    const n = missing.length;
    return `${n} sentence${n === 1 ? " is" : "s are"} not in any scene (sentence ${list(missing.map((i) => i + 1))})`;
  }
  if (backwards.length) return `${sceneWord(backwards)} ${list(backwards)} go${backwards.length === 1 ? "es" : ""} back to sentences already shown`;
  return null;
}

/** Scenes shorter than the look allows, and stills longer than it allows that a pause inside could cut. */
export function lengthProblems(facts: Pick<SceneCheckFacts, "look" | "scenes" | "pauses">): { short: number[]; long: number[]; min: number; max: number } {
  const { min, max } = sceneSeconds(facts.look as Look);
  const cuts = cutPoints(facts.pauses);
  const short: number[] = [];
  const long: number[] = [];
  for (const s of [...facts.scenes].sort((a, b) => a.t0 - b.t0)) {
    const len = s.t1 - s.t0;
    if (len < min - LENGTH_SLACK) short.push(s.idx);
    else if (len > max + LENGTH_SLACK && !(MOVING_KINDS as readonly string[]).includes(s.kind)) {
      const canCut = cuts.some((c) => c - s.t0 >= min - LENGTH_SLACK && s.t1 - c >= min - LENGTH_SLACK && c > s.t0 + PAUSE_TOLERANCE);
      if (canCut) long.push(s.idx);
    }
  }
  return { short, long, min, max };
}

/** AI scenes that name a real product anywhere (prompt, words on screen, description) — rule 2 wants a real photo. */
export function aiProductScenes(facts: Pick<SceneCheckFacts, "scenes" | "products">): number[] {
  const out: number[] = [];
  for (const s of facts.scenes) {
    if (!(AI_KINDS as readonly string[]).includes(s.kind)) continue;
    const texts = [s.prompt ?? "", typeof s.spec.prompt === "string" ? s.spec.prompt : "", s.description, ...onScreenTexts(s.spec ?? {})];
    if (texts.some((t) => t && findProducts(t, facts.products).length)) out.push(s.idx);
  }
  return out.sort((a, b) => a - b);
}

export function chapterProblem(facts: Pick<SceneCheckFacts, "chapters" | "scenes">): string | null {
  const n = facts.chapters.length;
  if (n < MIN_SCRIPT_CHAPTERS) return `The video has ${n} chapter${n === 1 ? "" : "s"}; it needs at least ${MIN_SCRIPT_CHAPTERS}`;
  const used = new Set(facts.scenes.map((s) => s.chapter_no));
  const empty = facts.chapters.filter((c) => !used.has(c.no)).map((c) => c.no);
  if (empty.length) return `Chapter ${list(empty)} ${empty.length === 1 ? "has" : "have"} no scenes`;
  return null;
}

const ISSUE_ORDER: IssueCode[] = ["cover", "gap", "overlap", "too_long", "pause", "content", "product", "schema", "clip_cap"];

function issueLine(issue: Issue, byIdx: Map<number, CheckScene>): string {
  const sc = issue.scenes;
  switch (issue.code) {
    case "cover":
      return "The scenes do not cover the whole voice from start to end";
    case "gap":
      return `Gap in time before ${where(sc, byIdx).replace(/^Scenes? /, (m) => m.toLowerCase())}`;
    case "overlap":
      return `${where(sc, byIdx)} start${sc.length === 1 ? "s" : ""} before the scene before ends`;
    case "too_long":
      return `${where(sc, byIdx)} keep${sc.length === 1 ? "s" : ""} one still picture on screen longer than 12 seconds`;
    case "pause":
      return `${where(sc, byIdx)} do${sc.length === 1 ? "es" : ""} not start on a pause in the voice`;
    case "content":
      return `${where(sc, byIdx)} mention${sc.length === 1 ? "s" : ""} something the studio does not make content about`;
    case "product":
      return `${where(sc, byIdx)} ask${sc.length === 1 ? "s" : ""} AI for a real product; use a real photo scene instead`;
    case "schema":
      return `${where(sc, byIdx)} ${sc.length === 1 ? "is" : "are"} not filled in right for their kind`;
    case "clip_cap":
      return issue.text.replace(/\.$/, "");
    default:
      return issue.text.replace(/\.$/, "");
  }
}

/** The automatic check. Pass → the one-line summary for step 4. Fail → the problems in plain words, most important first. */
export function judgeScenePlan(facts: SceneCheckFacts): SceneVerdict {
  const scenes = [...facts.scenes].sort((a, b) => a.t0 - b.t0);
  const byIdx = new Map(scenes.map((s) => [s.idx, s]));
  if (!scenes.length) return { pass: false, problems: ["The plan has no scenes"] };
  const problems: string[] = [];

  const sent = sentenceProblem(scenes, facts.sentences);
  if (sent) problems.push(sent);

  const { issues } = validatePlan(scenes, facts);
  const red = issues.filter((i) => i.level === "red");
  // Rule 2, wider than the prompt-only Phase 7 check: an AI scene naming a real product anywhere.
  const aiProducts = aiProductScenes({ scenes, products: facts.products });
  const productIssue = red.find((i) => i.code === "product");
  const productScenes = [...new Set([...(productIssue?.scenes ?? []), ...aiProducts])].sort((a, b) => a - b);
  const reds = red.filter((i) => i.code !== "product");
  if (productScenes.length) reds.push({ code: "product", level: "red", scenes: productScenes, text: "" });
  reds.sort((a, b) => ISSUE_ORDER.indexOf(a.code) - ISSUE_ORDER.indexOf(b.code));
  for (const i of reds) problems.push(issueLine(i, byIdx));

  const len = lengthProblems({ look: facts.look, scenes, pauses: facts.pauses });
  if (len.short.length) problems.push(`${where(len.short, byIdx)} ${len.short.length === 1 ? "is" : "are"} shorter than ${len.min} seconds (this look needs ${len.min}–${len.max} s a scene)`);
  if (len.long.length) problems.push(`${where(len.long, byIdx)} ${len.long.length === 1 ? "is" : "are"} longer than ${len.max} seconds and can be cut at a pause (this look needs ${len.min}–${len.max} s a scene)`);

  const ch = chapterProblem({ chapters: facts.chapters, scenes });
  if (ch) problems.push(ch);

  if (problems.length) return { pass: false, problems };
  const n = scenes.length;
  const longest = Math.max(...scenes.map((s) => s.t1 - s.t0));
  return {
    pass: true,
    summary: `${n} scene${n === 1 ? "" : "s"} cover every sentence in order, every cut on a pause, longest scene ${longest.toFixed(1)} s, ${facts.chapters.length} chapters, content check clear`,
  };
}

/** At most MAX_PROBLEM_LINES lines; the rest are counted on the last line. */
export function problemLines(problems: string[]): string[] {
  if (problems.length <= MAX_PROBLEM_LINES) return problems;
  const keep = problems.slice(0, MAX_PROBLEM_LINES - 1);
  const more = problems.length - keep.length;
  return [...keep, `and ${more} more problem${more === 1 ? "" : "s"}`];
}

/** The failed try's reason (run page) — the same lines are the next try's hint to Claude. */
export function sceneFailureText(problems: string[]): string {
  return `The scene plan did not pass the automatic check: ${problemLines(problems).join("; ")}`;
}

/** What Claude is told when it plans again after a failed check. */
export function replanHint(problems: string[] | string): string {
  const text = Array.isArray(problems) ? problemLines(problems).map((p) => `- ${p}.`).join("\n") : problems.trim();
  return `The last scene plan did not pass the automatic check. Fix these this time (times are where the old scenes started):\n${text}`.slice(0, 1400);
}
