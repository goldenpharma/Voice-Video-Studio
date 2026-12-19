import { STAGE_TEXT, type StageContext, type StageDef, type StagePoll, type StageStart } from "@/lib/auto/stages-core";
import type { JobState } from "@/lib/auto/stages/script";
import { problemLines } from "@/lib/auto/scene-check-core";

/**
 * Phase A6 — stage `package`: the upload pack of an automatic video, through the Upload tab's own paths.
 *   1. Titles (step 9): "Suggest 3 with Claude" (Claude meter; money reserved first, the per-video cap applies),
 *      saved as A/B/C with the preferred one and why. The title checks (length, must-include words, US spelling,
 *      content rules) must pass.
 *   2. Description (step 10): Claude's hook, tags and pinned comment in one call; chapters come from the real voice
 *      timings (first 0:00, at least 3, each ≥ 10 s), the credits line from the photos, 8–12 tags.
 *   3. Thumbnails (step 8): the studio draws 3 from the video's real photos plus big words from the titles (free),
 *      then the usual thumbnail check; the two thumbnail ticks are recorded as the automatic check.
 * A piece that is already complete is not made again, so a retry only redoes what is missing (owner rule G4).
 * Nothing here schedules, uploads or publishes (G2).
 */

export type Section = { ok: boolean; problems: string[] };

export type PackFacts = {
  titles: Section & { titles: { slot: "A" | "B" | "C"; title: string }[] };
  /** Description + tags + pinned comment (step 10). */
  description: Section & {
    /** Problems Claude cannot fix (no chapters from the voice, a photo without its credit): fail before paying. */
    blocking: string[];
    /** The pieces Claude should write. */
    want: ("hook" | "tags" | "pinned")[];
  };
  thumbs: Section & {
    /** A thumbnail check is still going. */
    checking: boolean;
    /** Every thumbnail there is the right size and kind (only the two ticks may be missing). */
    picturesOk: boolean;
    ticked: boolean;
  };
};

export type PackageDeps = {
  packFacts(ctx: StageContext): Promise<PackFacts | null>;
  startTitles(ctx: StageContext): Promise<{ ok: true; jobId: string } | { ok: false; error: string }>;
  startBits(ctx: StageContext, want: PackFacts["description"]["want"]): Promise<{ ok: true; jobId: string } | { ok: false; error: string }>;
  /** Draws the thumbnails (words from the titles); jobId null when every slot already has a person's upload. */
  startThumbs(ctx: StageContext, titles: PackFacts["titles"]["titles"]): Promise<{ ok: true; jobId: string | null } | { ok: false; error: string }>;
  jobState(jobId: string): Promise<JobState>;
  /** Saves a finished job's result the way its callback does (safe to repeat; catches a lost callback). */
  applyJob(jobId: string): Promise<void>;
  /** The two thumbnail ticks for the owner who started the run, as the automatic check. */
  tickThumbs(ctx: StageContext): Promise<void>;
};

export const PACKAGE_STAGE_MINUTES = 90;

type Piece = "titles" | "bits" | "thumbs";
const PIECE_NAME: Record<Piece, string> = { titles: "The titles", bits: "The description pieces", thumbs: "The thumbnails" };

type Detail = { piece: Piece | null; titlesJob: string | null; bitsJob: string | null; thumbsJob: string | null; applied: string | null };

function detailOf(ctx: StageContext): Detail {
  const d = ctx.detail;
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  const piece = d.piece === "titles" || d.piece === "bits" || d.piece === "thumbs" ? d.piece : null;
  return { piece, titlesJob: s(d.titlesJob), bitsJob: s(d.bitsJob), thumbsJob: s(d.thumbsJob), applied: s(d.applied) };
}

const lines = (p: string[]) => problemLines(p).join("; ");
const clean = (t: string) => t.replace(/\.$/, "");

type Step = "done" | { fail: string; detail?: Record<string, unknown> } | { waiting: true; jobId?: string | null; detail: Detail } | "waiting";

/** Works out the next thing to do this try, from what the pack already has. */
async function next(deps: PackageDeps, ctx: StageContext, d: Detail): Promise<Step> {
  const f = await deps.packFacts(ctx);
  if (!f) return { fail: "The video for this run is gone" };

  // 1. Titles (step 9).
  if (!f.titles.ok) {
    if (d.titlesJob) return { fail: `The titles did not pass the checks: ${lines(f.titles.problems)}`, detail: { problems: problemLines(f.titles.problems) } };
    const r = await deps.startTitles(ctx);
    if (!r.ok) return { fail: `Claude could not start the titles: ${clean(r.error)}` };
    return { waiting: true, jobId: r.jobId, detail: { ...d, piece: "titles", titlesJob: r.jobId } };
  }

  // 2. Description, tags and pinned comment (step 10).
  if (!f.description.ok) {
    if (f.description.blocking.length) return { fail: `The description cannot be finished: ${lines(f.description.blocking)}`, detail: { problems: problemLines(f.description.blocking) } };
    if (d.bitsJob || !f.description.want.length) return { fail: `The description did not pass the checks: ${lines(f.description.problems)}`, detail: { problems: problemLines(f.description.problems) } };
    const r = await deps.startBits(ctx, f.description.want);
    if (!r.ok) return { fail: `Claude could not start the description: ${clean(r.error)}` };
    return { waiting: true, jobId: r.jobId, detail: { ...d, piece: "bits", bitsJob: r.jobId } };
  }

  // 3. Thumbnails (step 8).
  if (!f.thumbs.ok) {
    if (f.thumbs.checking) return { waiting: true, jobId: null, detail: { ...d, piece: null } };
    if (!d.thumbsJob) {
      const r = await deps.startThumbs(ctx, f.titles.titles);
      if (!r.ok) return { fail: `The thumbnails could not start: ${clean(r.error)}` };
      if (r.jobId) return { waiting: true, jobId: r.jobId, detail: { ...d, piece: "thumbs", thumbsJob: r.jobId } };
      d = { ...d, thumbsJob: "none" };
    }
    if (!f.thumbs.picturesOk) return { fail: `The thumbnails did not pass the checks: ${lines(f.thumbs.problems)}`, detail: { problems: problemLines(f.thumbs.problems) } };
    if (!f.thumbs.ticked) {
      await deps.tickThumbs(ctx);
      const again = await deps.packFacts(ctx);
      if (again?.thumbs.ok) return "done";
      return { fail: `The thumbnails did not pass the checks: ${lines(again?.thumbs.problems ?? f.thumbs.problems)}` };
    }
    return { fail: `The thumbnails did not pass the checks: ${lines(f.thumbs.problems)}` };
  }
  return "done";
}

/** The job this try is waiting for: still going, failed (a failed try), or finished and saved. */
async function settleJob(deps: PackageDeps, ctx: StageContext, d: Detail): Promise<"waiting" | "ok" | { fail: string }> {
  const jobId = ctx.jobId;
  if (!jobId || d.applied === jobId) return "ok";
  const js = await deps.jobState(jobId);
  if (js.state === "running") return "waiting";
  const name = d.piece ? PIECE_NAME[d.piece] : "This part";
  if (js.state === "failed") return { fail: `${name} could not be made: ${clean(js.message)}` };
  await deps.applyJob(jobId);
  return "ok";
}

export function makePackageStage(deps: PackageDeps): StageDef {
  return {
    id: "package",
    label: STAGE_TEXT.package.label,
    tryInstead: STAGE_TEXT.package.tryInstead,
    maxMinutes: PACKAGE_STAGE_MINUTES,
    async start(ctx): Promise<StageStart> {
      // Each try starts its own pieces again from what is still missing.
      const fresh: Detail = { piece: null, titlesJob: null, bitsJob: null, thumbsJob: null, applied: null };
      const s = await next(deps, { ...ctx, detail: { ...ctx.detail, ...fresh } }, fresh);
      if (s === "done" || s === "waiting") return { detail: fresh };
      if ("fail" in s) return { fail: s.fail };
      return { jobId: s.jobId ?? null, detail: s.detail };
    },
    async poll(ctx): Promise<StagePoll> {
      let d = detailOf(ctx);
      const settled = await settleJob(deps, ctx, d);
      if (settled === "waiting") return "waiting";
      if (settled !== "ok") return settled;
      if (ctx.jobId) d = { ...d, applied: ctx.jobId };
      const s = await next(deps, ctx, d);
      if (s === "done") return "done";
      if (s === "waiting") return "waiting";
      if ("fail" in s) return s;
      // A new job started (or a thumbnail check is going): keep the notes and, when there is one, the new job.
      return { waiting: true, detail: s.detail, ...(s.jobId ? { jobId: s.jobId } : {}) };
    },
  };
}
