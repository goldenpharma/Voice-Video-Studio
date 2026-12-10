/** Self-test (Phase 17): the four test cards, the 13 result rows and their words. Pure — no server imports. */
import { STEPS } from "@/lib/steps-core";
import type { SelftestLook } from "./fixtures/scripts";

export type { SelftestLook } from "./fixtures/scripts";
export const SELFTEST_LOOKS: readonly SelftestLook[] = ["doodle", "cards", "maps", "painted"];

export type LookCard = { look: SelftestLook; name: string; channelSlug: string; channelName: string; note: string | null };

/** The four cards. The AI-painted test uses Handset Graveyard's channel profile (A17.3). */
export const LOOK_CARDS: Record<SelftestLook, LookCard> = {
  doodle: { look: "doodle", name: "Whiteboard doodle", channelSlug: "handset-graveyard", channelName: "Handset Graveyard", note: null },
  cards: { look: "cards", name: "Comparison cards", channelSlug: "prompt-to-frame", channelName: "Prompt To Frame", note: "Uses two built-in 20-second test recordings." },
  maps: { look: "maps", name: "Dark maps", channelSlug: "the-vanishing-road", channelName: "The Vanishing Road", note: null },
  painted: { look: "painted", name: "AI-painted", channelSlug: "handset-graveyard", channelName: "Handset Graveyard", note: "Uses Handset Graveyard's channel profile." },
};

export function isSelftestLook(v: unknown): v is SelftestLook {
  return typeof v === "string" && (SELFTEST_LOOKS as readonly string[]).includes(v);
}

export type SelftestStepState = "todo" | "running" | "done" | "failed" | "skipped";
export type SelftestStep = { no: number; name: string; state: SelftestStepState; line: string; what?: string | null; tryThis?: string | null };
export type SelftestStatus = "running" | "passed" | "failed";

export const SKIPPED_LINE = "Skipped — test videos are never uploaded or scheduled.";

/** The 13 result rows of a new run; steps 12 and 13 are always skipped (test videos never go live). */
export function freshSelftestSteps(): SelftestStep[] {
  return STEPS.map((s) => ({ no: s.no, name: s.name, state: s.no >= 12 ? "skipped" : "todo", line: s.no >= 12 ? SKIPPED_LINE : "Not started" }));
}

/** Script words as the voice speaks them: heading lines dropped, punctuation stripped (pretend listener labels). */
export function spokenWords(script: string): string[] {
  return script
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((l) => !/^\s*(#|chapter\b)/i.test(l))
    .join(" ")
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}'’]/gu, ""))
    .filter(Boolean);
}

/** The spoken script (headings removed), paragraphs kept: what Voice Studio is given. */
export function spokenScript(script: string): string {
  return script
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split("\n")
        .filter((l) => !/^\s*(#|chapter\b)/i.test(l))
        .join(" ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n");
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Rough length at a normal speaking pace (150 words a minute). */
export function scriptLength(script: string): string {
  return clock((spokenWords(script).length / 150) * 60);
}

/** "About ₹6 paid + ₹12 Claude" for a real-mode run; pretend runs are free. Kokoro voices are always free. */
export function estimateLine(look: SelftestLook, pretend: boolean, p: { pictureInr: number; claudeInr: number; pictures: number }): string {
  if (pretend) return "Free (pretend services)";
  const paid = look === "painted" ? Math.max(1, Math.round(p.pictures * p.pictureInr)) : 0;
  const claude = Math.max(1, Math.round(p.claudeInr));
  return paid > 0 ? `About ₹${paid} paid + ₹${claude} Claude` : `About ₹${claude} Claude (voice and building are free)`;
}

/** Claude estimate for one real test run: the fact list and the scene plan (USD). */
export const CLAUDE_TEST_USD = 0.14;
/** AI pictures painted in one real AI-painted test (one per sentence on a painted scene; about half the scenes). */
export const PAINTED_TEST_PICTURES = 12;

/** Longest a single step may stay "Working" before the run is marked failed. */
export const STEP_TIMEOUT_MS = 30 * 60_000;

export function overall(steps: SelftestStep[]): SelftestStatus {
  if (steps.some((s) => s.state === "failed")) return "failed";
  return steps.every((s) => s.state === "done" || s.state === "skipped") ? "passed" : "running";
}
