import "server-only";
import { createHash } from "node:crypto";
import { studioDb } from "@/lib/supabase/service";
import { getProject, updateProject } from "@/lib/projects";
import { getChannelById } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { addActivity, getSteps, setStep, type Actor } from "@/lib/steps";
import { activityText, checkAction, type StepState } from "@/lib/steps-core";
import { getAlignment, getChapters, getCurrentVoiceover, type AlignmentRow } from "@/lib/voiceovers";
import { effectiveSentences } from "@/lib/timings-core";
import { loadJob, startJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { isActive, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { claudeConnected } from "@/lib/research";
import { claudeMeter, quoteClaude } from "@/lib/claude-money";
import { estimateClaudeInr } from "@/lib/claude-core";
import { profile } from "@/lib/facts";
import { guardContent } from "@/lib/content-check-server";
import { productTerms } from "@/lib/content-check";
import { isLook, kindsFor, validateSpec, AI_KINDS, type Look } from "@/lib/scenes/schema";
import { blockingReason, sceneTexts, validatePlan, type CheckItem, type Issue, type SceneLike } from "@/lib/scenes/validate";
import { buildSummary, needsReapproval, REAPPROVAL_MESSAGE, type PlanCounts } from "@/lib/scenes/summary";
import { needsAfterEdit, type Need } from "@/lib/scenes/needs";
import {
  addSceneAt,
  handPlan,
  mergeWithNext,
  planChapters,
  planEstimate,
  REDO_MAX_TOKENS,
  REDO_PROMPT_CHARS,
  splitScene,
  wordsFor,
  type EditResult,
  type EditScene,
  type PlanChapter,
  type TimedSentence,
} from "@/lib/scenes/edit";
import type { SideOption, WordTime } from "@/lib/scenes/forms";
import type { Member } from "@/lib/members";
import type { Channel } from "@/lib/channels-core";
import type { Project } from "@/lib/projects-core";
import type { StudioSettings } from "@/lib/settings-schema";
import { loadSpeller } from "@/lib/spell";
import { AUTO_PASSED } from "@/lib/auto/voice-check-core";
import type { SceneCheckFacts } from "@/lib/auto/scene-check-core";
import { drawnInstead } from "@/lib/auto/photos-core";

/**
 * Project → Scenes tab (Phase 7, step 4 = STOP 1). Claude plans the scenes through the Phase 6 money path
 * (estimate → reserve on the `claude` meter → settle). Only the owner approves; that is checked here, on the server.
 * There is no check of any kind for people, faces or animals (rule 1 removed by the owner).
 */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data: T; message?: string };

export type PlanStatus = "planning" | "draft" | "awaiting_owner" | "approved" | "changes_asked";
export type CharacterStyle = "stick" | "round_head" | "none";
export const CHARACTER_STYLES: CharacterStyle[] = ["stick", "round_head", "none"];

export type PlanRow = {
  id: string;
  project_id: string;
  version: number;
  look: Look;
  character_style: CharacterStyle;
  status: PlanStatus;
  summary_lines: string[];
  counts: Partial<PlanCounts>;
  notes: string;
  music_on: boolean;
  approved_counts: Partial<PlanCounts> | null;
  approved_look: string | null;
  approved_by: string | null;
  approved_at: string | null;
  changes_comment: string | null;
  job_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export const PLAN_COLUMNS =
  "id, project_id, version, look, character_style, status, summary_lines, counts, notes, music_on, approved_counts, approved_look, approved_by, approved_at, changes_comment, job_id, created_by, created_at, updated_at";

export type SceneRow = EditScene & {
  id: string;
  project_id: string;
  plan_id: string;
  asset_ids: string[];
  style_slug: string | null;
  spec_hash: string;
  thumb_path: string | null;
  updated_at: string;
};
export const SCENE_COLUMNS =
  "id, project_id, plan_id, idx, chapter_no, t0, t1, sentence_from, sentence_to, kind, description, spec, needs, asset_ids, prompt, style_slug, spec_hash, thumb_path, updated_at";

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

export function specHash(s: { kind: string; spec: unknown; description: string; prompt: string | null }): string {
  return createHash("sha1").update(JSON.stringify([s.kind, s.spec, s.description, s.prompt])).digest("hex").slice(0, 16);
}

// ---------------------------------------------------------------- reading

export async function getPlan(projectId: string): Promise<PlanRow | null> {
  const { data, error } = await studioDb().from("scene_plans").select(PLAN_COLUMNS).eq("project_id", projectId).order("version", { ascending: false }).limit(1);
  if (error) throw new Error("Could not read the scene plan");
  const row = ((data ?? []) as PlanRow[])[0];
  if (!row) return null;
  const plan: PlanRow = { ...row, summary_lines: row.summary_lines ?? [], counts: row.counts ?? {} };
  return settleFailedPlanning(plan);
}

/**
 * A plan still marked "Planning" whose Claude job failed or was stopped is not being planned any more: it goes
 * back to a draft, so 'Plan scenes with Claude', 'Plan this chapter' and 'Start by hand' work again. The job
 * link is kept, so the failure card still says what went wrong.
 */
async function settleFailedPlanning(plan: PlanRow): Promise<PlanRow> {
  if (plan.status !== "planning" || !plan.job_id) return plan;
  const job = await loadJob(plan.job_id);
  if (!job || (job.status !== "failed" && job.status !== "cancelled")) return plan;
  const { error } = await studioDb().from("scene_plans").update({ status: "draft", updated_at: new Date().toISOString() }).eq("id", plan.id).eq("status", "planning");
  return error ? plan : { ...plan, status: "draft" };
}

export async function listScenes(planId: string): Promise<SceneRow[]> {
  const { data, error } = await studioDb().from("scenes").select(SCENE_COLUMNS).eq("plan_id", planId).order("idx", { ascending: true });
  if (error) throw new Error("Could not read the scenes");
  return ((data ?? []) as SceneRow[]).map((s) => ({
    ...s,
    t0: n(s.t0),
    t1: n(s.t1),
    spec: s.spec && typeof s.spec === "object" ? s.spec : {},
    needs: Array.isArray(s.needs) ? s.needs : [],
    asset_ids: Array.isArray(s.asset_ids) ? s.asset_ids : [],
  }));
}

type Ctx = {
  project: Project;
  channel: Channel;
  settings: StudioSettings;
  align: AlignmentRow;
  sentences: TimedSentence[];
  chapters: PlanChapter[];
  duration: number;
  pauses: [number, number][];
  products: string[];
  characterStyle: CharacterStyle;
};

async function characterStyleOf(projectId: string): Promise<CharacterStyle> {
  const { data } = await studioDb().from("projects").select("character_style").eq("id", projectId).maybeSingle();
  const v = (data as { character_style?: string } | null)?.character_style;
  return CHARACTER_STYLES.includes(v as CharacterStyle) ? (v as CharacterStyle) : "stick";
}

/** Everything planning and checking need. Refuses until the current voiceover is accepted and timed. */
async function loadCtx(projectId: string): Promise<Ctx | Fail> {
  await loadSpeller(); // the on-screen spelling check needs the English dictionary
  const project = await getProject(projectId);
  if (!project) return { ok: false, error: "That video is not here." };
  if (project.archived_at) return { ok: false, error: "This video is archived. Restore it first." };
  const [vo, align, channel, settings, characterStyle] = await Promise.all([
    getCurrentVoiceover(projectId),
    getAlignment(projectId),
    getChannelById(project.channel_id),
    getSettings(),
    characterStyleOf(projectId),
  ]);
  if (!vo || !vo.accepted_at || !align || align.voiceover_id !== vo.id) return { ok: false, error: "Check the voiceover first." };
  if (!channel) return { ok: false, error: "The channel for this video is gone." };
  const eff = effectiveSentences(align.sentences, align.overrides);
  const sentences: TimedSentence[] = eff.map((s) => ({ i: s.i, text: s.text, t0: n(s.t0), t1: n(s.t1) }));
  const d = n(align.duration_seconds);
  const duration = d > 0 ? d : (sentences[sentences.length - 1]?.t1 ?? 0);
  const chapters = planChapters(await getChapters(projectId), sentences, duration, project.title);
  return {
    project,
    channel,
    settings,
    align,
    sentences,
    chapters,
    duration,
    pauses: (align.pauses ?? []).map(([a, b]) => [n(a), n(b)] as [number, number]),
    products: productTerms(channel.brand_terms ?? [], project.script_text ?? ""),
    characterStyle,
  };
}

function asSceneLike(s: EditScene): SceneLike {
  return { idx: s.idx, t0: s.t0, t1: s.t1, kind: s.kind, spec: s.spec, prompt: s.prompt, description: s.description };
}

function checkPlan(ctx: Ctx, look: Look, scenes: EditScene[]): { issues: Issue[]; checks: CheckItem[] } {
  return validatePlan(scenes.map(asSceneLike), {
    look,
    duration: ctx.duration,
    pauses: ctx.pauses,
    aiClipCap: ctx.settings.ai_clips_per_video,
    products: ctx.products,
    script: ctx.project.script_text ?? "",
    brandTerms: ctx.channel.brand_terms ?? [],
  });
}

function summaryFor(ctx: Ctx, plan: Pick<PlanRow, "look" | "character_style" | "music_on">, scenes: EditScene[]) {
  return buildSummary({
    scenes,
    chapters: ctx.chapters.map((c) => ({ no: c.no, title: c.title, t0: c.t0 })),
    look: plan.look,
    characterStyle: plan.character_style,
    musicOn: plan.music_on,
    duration: ctx.duration,
    pauses: ctx.pauses,
    usdInrRate: ctx.settings.usd_inr_rate,
  });
}

// ---------------------------------------------------------------- what the tab shows

export type SceneItem = SceneRow & { words: string; seconds: number };

export type ScenesView = {
  ready: { ok: true } | { ok: false; reason: string };
  look: Look;
  characterStyle: CharacterStyle;
  musicOn: boolean;
  aiClipCap: number;
  plan: PlanRow | null;
  scenes: SceneItem[];
  chapters: { no: number; title: string; t0: number; t1: number }[];
  checks: CheckItem[];
  blocking: string | null;
  summary: string[];
  step4: StepState | null;
  claude: { connected: boolean; stopped: boolean; line: { tone: "amber" | "red"; text: string } | null };
  costs: { plan: number; chapters: Record<number, number>; redo: number };
  /** The planning job while it runs, or when it failed (its card shows what failed). */
  job: JobView | null;
  planFailed: boolean;
  kinds: string[];
  products: string[];
  brandTerms: string[];
  script: string;
  duration: number;
  /** Cards look: the sides with their marked sections and close-ups, for the scene forms (Phase 10). */
  sides: SideOption[];
  /** Cards look: the timed words of the first minute (hook captions are filled from them and snap to them). */
  wordTimes: WordTime[];
  /** AI-painted look (Phase 11): the styles to pick from, the video's style and the cost estimate. */
  painted: { styles: { slug: string; name: string }[]; style: string | null; unitInr: number; leftInr: number | null; pictures: number };
};

export async function scenesView(projectId: string): Promise<ScenesView | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const [ctxOr, plan, steps, meter, connected, settings, characterStyle] = await Promise.all([
    loadCtx(projectId),
    getPlan(projectId),
    getSteps(projectId),
    claudeMeter(),
    claudeConnected(),
    getSettings(),
    characterStyleOf(projectId),
  ]);
  const ctx = "project" in ctxOr ? ctxOr : null;
  const look: Look = plan?.look ?? (isLook(project.look) ? project.look : "doodle");
  const scenes = plan ? await listScenes(plan.id) : [];
  const planJob = plan?.job_id ? await loadJob(plan.job_id) : null;
  const items: SceneItem[] = scenes.map((s) => ({ ...s, words: ctx ? wordsFor(ctx.sentences, s.sentence_from, s.sentence_to) : "", seconds: Math.round((s.t1 - s.t0) * 10) / 10 }));
  const checked = ctx && plan && scenes.length ? checkPlan(ctx, plan.look, scenes) : null;
  const chapterCosts: Record<number, number> = {};
  let planCost = 0;
  let redoCost = 0;
  if (ctx) {
    const est = planEstimate(ctx.chapters, 1500);
    planCost = estimateClaudeInr({ promptChars: est.promptChars, maxTokens: est.maxTokens }, meter.prices);
    for (const c of ctx.chapters) {
      const e = planEstimate([c], 1500);
      chapterCosts[c.no] = estimateClaudeInr({ promptChars: e.promptChars, maxTokens: e.maxTokens }, meter.prices);
    }
    redoCost = estimateClaudeInr({ promptChars: REDO_PROMPT_CHARS + 2500, maxTokens: REDO_MAX_TOKENS }, meter.prices);
  }
  return {
    ready: ctx ? { ok: true } : { ok: false, reason: (ctxOr as Fail).error },
    look,
    characterStyle: plan?.character_style ?? characterStyle,
    musicOn: plan?.music_on ?? project.music_enabled,
    aiClipCap: settings.ai_clips_per_video,
    plan,
    scenes: items,
    chapters: (ctx?.chapters ?? []).map((c) => ({ no: c.no, title: c.title, t0: c.t0, t1: c.t1 })),
    checks: checked?.checks ?? [],
    blocking: checked ? blockingReason(checked.issues) : plan ? "There are no scenes yet." : null,
    summary: plan?.summary_lines ?? [],
    step4: steps.find((s) => s.step_no === 4)?.state ?? null,
    claude: { connected, stopped: meter.level === "stopped", line: meter.line },
    costs: { plan: planCost, chapters: chapterCosts, redo: redoCost },
    job: planJob && (isActive(planJob.status) || planJob.status === "failed") ? toView(planJob) : null,
    planFailed: Boolean(planJob && planJob.status === "failed"),
    kinds: kindsFor(look),
    products: ctx?.products ?? [],
    brandTerms: ctx?.channel.brand_terms ?? [],
    script: project.script_text ?? "",
    duration: ctx?.duration ?? 0,
    ...(await cardsExtras(look, projectId, ctx)),
    painted: await paintedExtras(projectId, scenes, ctx?.duration ?? 0),
  };
}

/** Styles, the video's painted style, ₹ per picture and the month's budget left, for the AI-painted look's estimate. */
async function paintedExtras(projectId: string, scenes: SceneRow[], duration: number): Promise<ScenesView["painted"]> {
  const { listStyles, aiPrices, moneyView } = await import("@/lib/ai");
  const { pictureCost, pickStyle, estimatePictures } = await import("@/lib/ai-core");
  const [styles, prices, money, row] = await Promise.all([
    listStyles().catch(() => []),
    aiPrices().catch(() => ({ pictureUsd: 0.005, clipUsdPerSecond: 0.06, rate: 95 })),
    moneyView().catch(() => null),
    studioDb().from("projects").select("painted_style_slug").eq("id", projectId).maybeSingle(),
  ]);
  const saved = (row.data as { painted_style_slug?: string | null } | null)?.painted_style_slug ?? null;
  const planned = scenes.filter((s) => s.kind === "ai_picture").length;
  return {
    styles: styles.filter((x) => x.enabled).map((x) => ({ slug: x.slug, name: x.name })),
    style: pickStyle(styles, saved, null)?.slug ?? null,
    unitInr: pictureCost(prices.pictureUsd, prices.rate).inr,
    leftInr: money?.leftInr ?? null,
    pictures: planned || estimatePictures(duration),
  };
}

/** The cards look's sides for the planner: names, whether a recording is in, and the marked sections (Phase 10). */
async function plannerSides(projectId: string): Promise<{ slot: string; name: string; has_recording: boolean; sections: { name: string; t0: number; t1: number }[] }[]> {
  const { sidesForWorker } = await import("@/lib/recordings");
  const sw = await sidesForWorker(projectId).catch(() => null);
  return (sw?.sides ?? []).map((x) => ({ slot: x.slot, name: x.name, has_recording: Boolean(x.asset_id) && !sw!.gone.includes(x.slot), sections: x.sections }));
}

async function cardsExtras(look: Look, projectId: string, ctx: Ctx | null): Promise<{ sides: SideOption[]; wordTimes: WordTime[] }> {
  if (look !== "cards") return { sides: [], wordTimes: [] };
  const { sidesForWorker } = await import("@/lib/recordings");
  const sw = await sidesForWorker(projectId).catch(() => null);
  const sides: SideOption[] = (sw?.sides ?? []).map((x) => ({ slot: x.slot, name: x.name, sections: x.sections.map((q) => q.name), crops: x.crops.map((c) => c.name) }));
  const wordTimes: WordTime[] = ctx
    ? effectiveSentences(ctx.align.sentences, ctx.align.overrides)
        .flatMap((x) => (x.words ?? []).map(([w, a, b]) => [String(w), Number(a), Number(b)] as WordTime))
        .filter(([, a]) => a <= 60)
    : [];
  return { sides, wordTimes };
}

// ---------------------------------------------------------------- planning with Claude

/**
 * `hint` (Phase A3): an automatic video's re-plan after its scene check failed — the problems to fix, sent to Claude
 * with the team's notes (never saved as the plan's notes, never shown as the team's words).
 */
export type PlanOptions = { look: string; characterStyle: string; musicOn: boolean; notes: string; chapterNo?: number | null; paintedStyle?: string | null; hint?: string | null };

async function planBusy(plan: PlanRow | null): Promise<boolean> {
  if (!plan?.job_id) return false;
  const j = await loadJob(plan.job_id);
  return Boolean(j && isActive(j.status));
}

/**
 * The painted style the planner is told (Phase 11): the one picked on the plan card for the AI-painted look (saved on the
 * video), else the video's saved style, else the first style switched on. Its slug goes in each ai_picture scene.
 */
async function plannerStyle(projectId: string, opts: PlanOptions): Promise<string> {
  const { listStyles, isStyleSlug } = await import("@/lib/ai");
  const { pickStyle } = await import("@/lib/ai-core");
  const styles = await listStyles().catch(() => []);
  const { data } = await studioDb().from("projects").select("painted_style_slug").eq("id", projectId).maybeSingle();
  const saved = (data as { painted_style_slug?: string | null } | null)?.painted_style_slug ?? null;
  const want = isStyleSlug(opts.paintedStyle) ? opts.paintedStyle : null;
  const picked = pickStyle(styles, want, saved);
  if (picked && opts.look === "painted" && picked.slug !== saved) await studioDb().from("projects").update({ painted_style_slug: picked.slug }).eq("id", projectId);
  return picked?.slug ?? "cinematic illustration";
}

/** "Plan scenes with Claude" (whole video) or "Plan this chapter". Cost shown first; refused over the Claude limit. */
export async function startScenePlan(me: Member, projectId: string, opts: PlanOptions): Promise<Ok<{ jobId: string }> | Fail> {
  const ctx = await loadCtx(projectId);
  if (!("project" in ctx)) return ctx;
  if (!isLook(opts.look)) return { ok: false, error: "Pick a look." };
  const style = CHARACTER_STYLES.includes(opts.characterStyle as CharacterStyle) ? (opts.characterStyle as CharacterStyle) : "stick";
  const notes = (opts.notes ?? "").trim().slice(0, 2000);
  if (!(await claudeConnected())) return { ok: false, error: NOT_CONNECTED_MESSAGE };
  const guard = await guardContent({ projectId, memberId: me.id, fields: [{ where: "notes", text: notes }], products: [] });
  if (!guard.ok) return { ok: false, error: guard.error };

  let plan = await getPlan(projectId);
  if (await planBusy(plan)) return { ok: false, error: "Claude is already planning. Wait for it to finish." };
  const chapterNo = opts.chapterNo ?? null;
  const chapters = chapterNo ? ctx.chapters.filter((c) => c.no === chapterNo) : ctx.chapters;
  if (!chapters.length) return { ok: false, error: chapterNo ? "That chapter is not here." : "Check the voiceover first." };
  if (chapterNo && plan && plan.look !== opts.look) return { ok: false, error: "Plan the whole video again to change the look." };

  const others = chapterNo && plan ? (await listScenes(plan.id)).filter((s) => s.chapter_no !== chapterNo) : [];
  const hint = (opts.hint ?? "").trim().slice(0, 1400);
  const input = {
    channel: profile(ctx.channel),
    look: opts.look,
    character_style: style,
    music_on: Boolean(opts.musicOn),
    notes: hint ? [notes, hint].filter(Boolean).join("\n\n") : notes,
    ai_clip_cap: ctx.settings.ai_clips_per_video,
    ai_clips_used: others.filter((s) => s.kind === "ai_clip").length,
    style: await plannerStyle(projectId, opts),
    chapters,
    pauses: ctx.pauses,
    duration: ctx.duration,
    mode: chapterNo ? "chapter" : "full",
    chapter_no: chapterNo,
    ...(opts.look === "cards" ? { sides: await plannerSides(projectId) } : {}),
  };
  const est = planEstimate(chapters, JSON.stringify(input).length - chapters.reduce((m, c) => m + JSON.stringify(c).length, 0));
  const quote = await quoteClaude("scene_plan", { promptChars: est.promptChars, maxTokens: est.maxTokens });
  if (!quote.ok) return { ok: false, error: quote.message };

  const db = studioDb();
  const actor = actorOf(me);
  let created: string | null = null;
  if (!chapterNo || !plan) {
    const version = (plan?.version ?? 0) + 1;
    const ins = await db
      .from("scene_plans")
      .insert({ project_id: projectId, version, look: opts.look, character_style: style, status: "planning", notes, music_on: Boolean(opts.musicOn), created_by: me.id })
      .select(PLAN_COLUMNS)
      .single();
    if (ins.error || !ins.data) return { ok: false, error: "Could not start the plan. Try again." };
    plan = ins.data as PlanRow;
    created = plan.id;
  }
  const s = ctx.settings;
  const r = await startJob({
    type: "llm.scene_plan",
    projectId,
    title: chapterNo ? `Planning the scenes of chapter ${chapterNo}` : "Planning the scenes",
    input: {
      ...input,
      plan_id: plan.id,
      model: quote.prices.model,
      prices: { in_per_mtok: quote.prices.inPerMtok, out_per_mtok: quote.prices.outPerMtok, search_per_1000: quote.prices.searchPer1000 },
      usd_inr_rate: s.usd_inr_rate,
      max_tokens: est.perChapter,
    },
    keys: ["anthropic_api_key"],
    spend: quote.spend,
    actor,
  });
  if (!r.ok) {
    if (created) await db.from("scene_plans").delete().eq("id", created);
    return { ok: false, error: r.message };
  }
  await db.from("scene_plans").update({ job_id: r.jobId, updated_at: new Date().toISOString() }).eq("id", plan.id);
  await updateProject(projectId, { look: opts.look, music_enabled: Boolean(opts.musicOn) });
  await db.from("projects").update({ character_style: style }).eq("id", projectId);
  if (!chapterNo) {
    const steps = await getSteps(projectId);
    const s4 = steps.find((x) => x.step_no === 4);
    if (s4 && s4.state === "done") {
      await setStep(projectId, 4, "todo", "Planning the scenes again — needs the owner's OK again.", { actor, activity: `${actor.name} asked Claude to plan the scenes again, so the scene plan needs the owner's OK again.` });
    }
  }
  return { ok: true, data: { jobId: r.jobId }, message: quote.line };
}

function cleanScene(raw: Record<string, unknown>, look: Look): Omit<EditScene, "idx"> | null {
  const t0 = n(raw.t0);
  const t1 = n(raw.t1);
  const kind = String(raw.kind ?? "");
  if (!(t1 > t0) || !/^[a-z_]{2,30}$/.test(kind) || !kindsFor(look).includes(kind)) return null;
  const spec = raw.spec && typeof raw.spec === "object" && !Array.isArray(raw.spec) ? (raw.spec as Record<string, unknown>) : {};
  const needs = (Array.isArray(raw.needs) ? raw.needs : []).filter((x): x is Need => ["photo", "recording", "ai", "attention"].includes(String(x)));
  const prompt = typeof raw.prompt === "string" ? raw.prompt.slice(0, 2000) : null;
  return {
    chapter_no: Math.max(1, Math.round(n(raw.chapter_no) || 1)),
    t0: Math.round(t0 * 1000) / 1000,
    t1: Math.round(t1 * 1000) / 1000,
    sentence_from: Math.max(0, Math.round(n(raw.sentence_from))),
    sentence_to: Math.max(0, Math.round(n(raw.sentence_to))),
    kind,
    description: String(raw.description ?? "").slice(0, 500),
    spec,
    needs,
    prompt: (AI_KINDS as readonly string[]).includes(kind) ? prompt : null,
  };
}

function toRow(projectId: string, planId: string, s: EditScene, memberId: string | null) {
  return {
    ...(s.id ? { id: s.id } : {}),
    project_id: projectId,
    plan_id: planId,
    idx: s.idx,
    chapter_no: s.chapter_no,
    t0: s.t0,
    t1: s.t1,
    sentence_from: s.sentence_from,
    sentence_to: s.sentence_to,
    kind: s.kind,
    description: s.description.slice(0, 500),
    spec: s.spec,
    needs: s.needs,
    asset_ids: s.asset_ids ?? [],
    prompt: s.prompt,
    style_slug: s.style_slug ?? null,
    // Phase 12: the timeline's small frame stays with the scene through edits (it shows the last build).
    ...("thumb_path" in s ? { thumb_path: (s as { thumb_path?: string | null }).thumb_path ?? null } : {}),
    spec_hash: specHash(s),
    updated_by: memberId,
    updated_at: new Date().toISOString(),
  };
}

/** Replaces a plan's scene list (in time order, numbered from 1). Keeps scene ids so photos stay attached. */
async function writeScenes(projectId: string, planId: string, scenes: EditScene[], memberId: string | null, before: SceneRow[]): Promise<void> {
  const db = studioDb();
  const rows = [...scenes].sort((a, b) => a.t0 - b.t0).map((s, k) => toRow(projectId, planId, { ...s, idx: k + 1 }, memberId));
  const del = await db.from("scenes").delete().eq("plan_id", planId);
  if (del.error) throw new Error("Could not save the scenes");
  if (!rows.length) return;
  const ins = await db.from("scenes").insert(rows);
  if (ins.error) {
    // Put the old list back so nothing is lost.
    if (before.length) await db.from("scenes").insert(before.map((s) => toRow(projectId, planId, s, null)));
    throw new Error("Could not save the scenes");
  }
}

/**
 * After any change: summary lines and counts again; an approved plan whose numbers moved by more than 10%
 * (or whose look changed) goes back to the owner (A7.4).
 */
async function refreshPlan(ctx: Ctx, planIn: PlanRow, actor: Actor): Promise<{ reopened: boolean; why: string | null }> {
  const plan = (await getPlan(planIn.project_id)) ?? planIn;
  const scenes = await listScenes(plan.id);
  const { lines, counts } = summaryFor(ctx, plan, scenes);
  const patch: Record<string, unknown> = { summary_lines: lines, counts, updated_at: new Date().toISOString() };
  let reopened = false;
  let why: string | null = null;
  if (plan.status === "approved") {
    const r = needsReapproval(plan.approved_counts, counts, plan.approved_look);
    if (r.again) {
      reopened = true;
      why = r.why;
      patch.status = "awaiting_owner";
    }
  }
  await studioDb().from("scene_plans").update(patch).eq("id", plan.id);
  if (reopened) {
    await setStep(ctx.project.id, 4, "needs_owner", lines.join("\n"), { actor, activity: `${REAPPROVAL_MESSAGE}. ${why ?? ""}`.trim() });
  }
  return { reopened, why };
}

/**
 * "Try again" on a failed planning job starts a new job: the plan follows it (job link and "Planning"), so its
 * result is saved into the plan. Only when the plan still points at the failed job (nothing newer started).
 */
export async function relinkPlanJob(oldJobId: string, newJobId: string): Promise<void> {
  await studioDb()
    .from("scene_plans")
    .update({ job_id: newJobId, status: "planning", updated_at: new Date().toISOString() })
    .eq("job_id", oldJobId);
}

/** Saves a finished planning job into the plan (once: the plan's job link is claimed first). */
export async function applyScenePlanJob(jobId: string, jobIn?: JobRow, resultIn?: Record<string, unknown>): Promise<boolean> {
  const job = jobIn ?? (await loadJob(jobId));
  if (!job || job.type !== "llm.scene_plan" || job.status !== "done" || !job.project_id) return false;
  const result = resultIn ?? job.result ?? {};
  const planId = String(job.input.plan_id ?? "");
  const chapterNo = job.input.mode === "chapter" ? Math.round(n(job.input.chapter_no)) : null;
  const db = studioDb();
  const before = await getPlan(job.project_id);
  if (!before || before.id !== planId) return false;
  const claim = await db
    .from("scene_plans")
    .update({ job_id: null, ...(before.status === "planning" ? { status: "draft" } : {}), updated_at: new Date().toISOString() })
    .eq("id", planId)
    .eq("job_id", jobId)
    .select("id");
  if (claim.error || !Array.isArray(claim.data) || claim.data.length === 0) return false;

  const fresh = ((Array.isArray(result.scenes) ? result.scenes : []) as Record<string, unknown>[]).map((r) => cleanScene(r, before.look)).filter((x): x is Omit<EditScene, "idx"> => x !== null);
  const old = await listScenes(planId);
  const kept = chapterNo ? old.filter((s) => s.chapter_no !== chapterNo) : [];
  const all: EditScene[] = [...kept, ...fresh.map((s) => ({ ...s, idx: 0 }))];
  await writeScenes(job.project_id, planId, all, null, old);
  const attention = fresh.filter((s) => s.needs.includes("attention")).length;
  await addActivity(
    job.project_id,
    null,
    `Claude planned ${fresh.length} scene${fresh.length === 1 ? "" : "s"}${chapterNo ? ` for chapter ${chapterNo}` : ""}${attention ? ` (${attention} need${attention === 1 ? "s" : ""} attention)` : ""}.`,
  );
  const ctx = await loadCtx(job.project_id);
  if ("project" in ctx) await refreshPlan(ctx, before, null);
  return true;
}

export async function onScenePlanComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  await applyScenePlanJob(job.id, job, result);
}

/**
 * Self-test (Phase 17): saves the builder-made plan of a test video without asking Claude. Only for projects marked
 * as tests. The scenes go through the same cleaning, checks and summary as a planned one; returns the red reason
 * that would stop STOP 1, if any.
 */
export async function saveTestPlan(me: Member, projectId: string, look: Look, raw: Record<string, unknown>[], characterStyle: CharacterStyle = "stick"): Promise<Ok<{ planId: string; count: number; blocking: string | null }> | Fail> {
  const ctx = await loadCtx(projectId);
  if (!("project" in ctx)) return ctx;
  if (!ctx.project.is_test) return { ok: false, error: "Only test videos can use a built-in plan." };
  if (!isLook(look)) return { ok: false, error: "Pick a look." };
  const fresh = raw.map((r) => cleanScene(r, look)).filter((x): x is Omit<EditScene, "idx"> => x !== null);
  if (!fresh.length || fresh.length !== raw.length) return { ok: false, error: "The built-in plan has scenes this look cannot show." };
  const before = await getPlan(projectId);
  const db = studioDb();
  const ins = await db
    .from("scene_plans")
    .insert({ project_id: projectId, version: (before?.version ?? 0) + 1, look, character_style: characterStyle, status: "draft", notes: "Self-test plan", music_on: false, created_by: me.id })
    .select(PLAN_COLUMNS)
    .single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not save the plan. Try again." };
  const plan = ins.data as PlanRow;
  await writeScenes(projectId, plan.id, fresh.map((x) => ({ ...x, idx: 0 })), me.id, []);
  await updateProject(projectId, { look, music_enabled: false });
  await db.from("projects").update({ character_style: characterStyle }).eq("id", projectId);
  await addActivity(projectId, me.id, `The self-test planned ${fresh.length} scenes from its built-in plan.`);
  await refreshPlan(ctx, plan, actorOf(me));
  const scenes = await listScenes(plan.id);
  const blocking = blockingReason(checkPlan(ctx, look, scenes).issues);
  return { ok: true, data: { planId: plan.id, count: scenes.length, blocking } };
}

// ---------------------------------------------------------------- editing scenes

async function editable(projectId: string): Promise<{ ctx: Ctx; plan: PlanRow; scenes: SceneRow[] } | Fail> {
  const ctx = await loadCtx(projectId);
  if (!("project" in ctx)) return ctx;
  const plan = await getPlan(projectId);
  if (!plan) return { ok: false, error: "There is no scene plan yet." };
  if (await planBusy(plan)) return { ok: false, error: "Claude is planning. Wait for it to finish." };
  return { ctx, plan, scenes: await listScenes(plan.id) };
}

async function finishEdit(e: { ctx: Ctx; plan: PlanRow; scenes: SceneRow[] }, r: EditResult, me: Member): Promise<Ok<{ reopened: boolean }> | Fail> {
  if (!r.ok) return r;
  await writeScenes(e.ctx.project.id, e.plan.id, r.scenes, me.id, e.scenes);
  if (e.plan.status === "planning") await studioDb().from("scene_plans").update({ status: "draft" }).eq("id", e.plan.id);
  const ref = await refreshPlan(e.ctx, e.plan, actorOf(me));
  // The toast says why the approved plan went back to the owner (e.g. "The number of scenes changed from 4 to 5.").
  return { ok: true, data: { reopened: ref.reopened }, message: ref.reopened ? `${REAPPROVAL_MESSAGE}. ${ref.why ?? ""}`.trim() : r.message };
}

// ---------------------------------------------------------------- Phase 12: the timeline editor's way in

export type SceneCtx = Ctx;
export type EditorBase = { ctx: Ctx; plan: PlanRow; scenes: SceneRow[] };

/** The scene plan, its scenes and everything the checks need (refuses while Claude is planning). */
export async function editorBase(projectId: string): Promise<EditorBase | Fail> {
  return editable(projectId);
}

/** The Phase 7 plan checks (pause snapping, 12-second rule, clip cap, content, rule-2 product, schema). */
export function planIssues(ctx: Ctx, look: Look, scenes: EditScene[]): Issue[] {
  return checkPlan(ctx, look, scenes).issues;
}

/** On-screen texts and prompts of one scene, for the content check. */
export function textsOfScene(s: EditScene): { where: string; text: string }[] {
  return sceneTexts(asSceneLike(s)).map((f) => ({ where: f.where, text: f.text }));
}

/**
 * Saves an edited scene list. A change in which scenes exist or where they start rewrites the list (ids kept);
 * a change of fields only updates those rows. Then the plan summary again and the 10% re-approval rule (A7.4).
 */
export async function saveSceneList(e: EditorBase, next: EditScene[], me: Member, structural: boolean, changedIds: string[]): Promise<{ reopened: boolean; why: string | null }> {
  if (structural) await writeScenes(e.ctx.project.id, e.plan.id, next, me.id, e.scenes);
  else {
    const db = studioDb();
    for (const s of next.filter((x) => x.id && changedIds.includes(x.id))) {
      const { error } = await db.from("scenes").update(toRow(e.ctx.project.id, e.plan.id, s, me.id)).eq("id", s.id!).eq("plan_id", e.plan.id);
      if (error) throw new Error("Could not save the scene");
    }
  }
  if (e.plan.status === "planning") await studioDb().from("scene_plans").update({ status: "draft" }).eq("id", e.plan.id);
  return refreshPlan(e.ctx, e.plan, actorOf(me));
}

export type ScenePatch = { kind: string; description: string; spec: Record<string, unknown> };

/** Edit panel → Save. Content rules block the save; a real product in an AI prompt is saved but stays red (rule 2). */
export async function saveScene(me: Member, projectId: string, sceneId: string, patch: ScenePatch): Promise<Ok<{ reopened: boolean }> | Fail> {
  const e = await editable(projectId);
  if (!("ctx" in e)) return e;
  const s = e.scenes.find((x) => x.id === sceneId);
  if (!s) return { ok: false, error: "That scene is not here." };
  const kind = String(patch.kind ?? "");
  if (!kindsFor(e.plan.look).includes(kind)) return { ok: false, error: "Pick a kind this look can show." };
  const spec = patch.spec && typeof patch.spec === "object" && !Array.isArray(patch.spec) ? patch.spec : {};
  if (JSON.stringify(spec).length > 20_000) return { ok: false, error: "This scene has too much text." };
  const bad = validateSpec(e.plan.look, kind, spec);
  if (bad) return { ok: false, error: `This scene is not filled in right: ${bad}.` };
  const description = String(patch.description ?? "").trim().slice(0, 500);
  const prompt = (AI_KINDS as readonly string[]).includes(kind) && typeof spec.prompt === "string" ? spec.prompt.slice(0, 2000) : null;
  const next: EditScene = { ...s, kind, spec, description, prompt, needs: needsAfterEdit(kind, spec, s.asset_ids.length) };
  const fields = sceneTexts(asSceneLike(next));
  const guard = await guardContent({ projectId, memberId: me.id, fields: fields.map((f) => ({ where: f.where, text: f.text })), products: [] });
  if (!guard.ok) return { ok: false, error: guard.error };
  const r: EditResult = { ok: true, scenes: e.scenes.map((x) => (x.id === sceneId ? next : x)), message: `Scene ${s.idx} saved.` };
  return finishEdit(e, r, me);
}

/** "Switch to photo" (rule 2): the AI scene becomes a real photo scene with the prompt kept as search words. */
export async function switchToPhoto(me: Member, projectId: string, sceneId: string): Promise<Ok<{ reopened: boolean }> | Fail> {
  const e = await editable(projectId);
  if (!("ctx" in e)) return e;
  const s = e.scenes.find((x) => x.id === sceneId);
  if (!s) return { ok: false, error: "That scene is not here." };
  const query = String(s.spec.prompt ?? s.prompt ?? s.description ?? "").trim().slice(0, 120) || "real photo";
  const spec: Record<string, unknown> = { photo_query: query, move: "push_in" };
  const kind = "photo_full";
  const bad = kindsFor(e.plan.look).includes(kind) ? validateSpec(e.plan.look, kind, spec) : "no photo kind";
  if (bad) return { ok: false, error: "This look has no photo scene. Pick another kind in Edit." };
  const next: EditScene = { ...s, kind, spec, prompt: null, description: s.description || "Real photo", needs: needsAfterEdit(kind, spec, s.asset_ids.length) };
  return finishEdit(e, { ok: true, scenes: e.scenes.map((x) => (x.id === sceneId ? next : x)), message: `Scene ${s.idx} is now a real photo.` }, me);
}

/**
 * Auto video A4: a photo scene no photo could be found for becomes a drawn scene that fits the look (the drawing
 * without its photo, else the look's text or title card with the photo words or the spoken line). Never an AI
 * picture (rule 2). The words come from the script and the plan, which already passed the content check.
 */
export async function switchToDrawn(me: Member, projectId: string, sceneId: string): Promise<Ok<{ reopened: boolean; kind: string }> | Fail> {
  const e = await editable(projectId);
  if (!("ctx" in e)) return e;
  const s = e.scenes.find((x) => x.id === sceneId);
  if (!s) return { ok: false, error: "That scene is not here." };
  const look = e.plan.look as Look;
  const photoWords = String(s.spec.photo_query ?? s.spec.a_query ?? "").trim();
  const words = photoWords || wordsFor(e.ctx.sentences, s.sentence_from, s.sentence_to) || s.description;
  const drawn = drawnInstead(look, s, words);
  if (!drawn) return { ok: false, error: "This look has no drawn scene that fits. Pick another kind in Edit." };
  const next: EditScene = { ...s, kind: drawn.kind, spec: drawn.spec, prompt: null, description: s.description || "Drawn scene", asset_ids: [], needs: needsAfterEdit(drawn.kind, drawn.spec, 0) };
  const r = await finishEdit(e, { ok: true, scenes: e.scenes.map((x) => (x.id === sceneId ? next : x)), message: `Scene ${s.idx} is now a drawn scene.` }, me);
  if (!r.ok) return r;
  // The photos the scene was waiting for no longer belong to it.
  await studioDb().from("scene_assets").delete().eq("scene_id", sceneId);
  return { ok: true, data: { reopened: r.data.reopened, kind: drawn.kind }, message: r.message };
}

export async function splitSceneAt(me: Member, projectId: string, sceneId: string): Promise<Ok<{ reopened: boolean }> | Fail> {
  const e = await editable(projectId);
  if (!("ctx" in e)) return e;
  const s = e.scenes.find((x) => x.id === sceneId);
  if (!s) return { ok: false, error: "That scene is not here." };
  return finishEdit(e, splitScene(e.scenes, s.idx, e.ctx.pauses, e.ctx.sentences), me);
}

export async function mergeSceneWithNext(me: Member, projectId: string, sceneId: string): Promise<Ok<{ reopened: boolean }> | Fail> {
  const e = await editable(projectId);
  if (!("ctx" in e)) return e;
  const s = e.scenes.find((x) => x.id === sceneId);
  if (!s) return { ok: false, error: "That scene is not here." };
  return finishEdit(e, mergeWithNext(e.scenes, s.idx), me);
}

/** "Add scene by hand": a plain text scene at the pause nearest the time; with no scenes yet, one per sentence. */
export async function addSceneByHand(me: Member, projectId: string, at: number | null, opts?: { look?: string; characterStyle?: string; musicOn?: boolean }): Promise<Ok<{ reopened: boolean }> | Fail> {
  const ctx = await loadCtx(projectId);
  if (!("project" in ctx)) return ctx;
  let plan = await getPlan(projectId);
  if (await planBusy(plan)) return { ok: false, error: "Claude is planning. Wait for it to finish." };
  const scenes = plan ? await listScenes(plan.id) : [];
  if (!plan || scenes.length === 0) {
    const look = isLook(opts?.look) ? opts!.look : plan?.look ?? (isLook(ctx.project.look) ? ctx.project.look : "doodle");
    const style = CHARACTER_STYLES.includes(opts?.characterStyle as CharacterStyle) ? (opts!.characterStyle as CharacterStyle) : ctx.characterStyle;
    if (!plan) {
      const ins = await studioDb()
        .from("scene_plans")
        .insert({ project_id: projectId, version: 1, look, character_style: style, status: "draft", music_on: Boolean(opts?.musicOn ?? ctx.project.music_enabled), created_by: me.id })
        .select(PLAN_COLUMNS)
        .single();
      if (ins.error || !ins.data) return { ok: false, error: "Could not start the plan. Try again." };
      plan = ins.data as PlanRow;
    }
    const e = { ctx, plan, scenes };
    const made = handPlan(ctx.chapters, plan.look, ctx.duration);
    await addActivity(projectId, me.id, `${actorOf(me).name} started the scene plan by hand (${made.length} scenes).`);
    return finishEdit(e, { ok: true, scenes: made, message: `Started by hand: ${made.length} scenes, one per sentence.` }, me);
  }
  if (at === null || !Number.isFinite(at) || at < 0 || at > ctx.duration) return { ok: false, error: "Type a time inside the voiceover, like 1:05." };
  return finishEdit({ ctx, plan, scenes }, addSceneAt(scenes, at, plan.look, ctx.pauses, ctx.sentences), me);
}

// ---------------------------------------------------------------- redo one scene

export async function startSceneRedo(me: Member, projectId: string, sceneId: string, hint: string): Promise<Ok<{ jobId: string }> | Fail> {
  const e = await editable(projectId);
  if (!("ctx" in e)) return e;
  const s = e.scenes.find((x) => x.id === sceneId);
  if (!s) return { ok: false, error: "That scene is not here." };
  if (!(await claudeConnected())) return { ok: false, error: NOT_CONNECTED_MESSAGE };
  const h = (hint ?? "").trim().slice(0, 500);
  const guard = await guardContent({ projectId, memberId: me.id, fields: [{ where: "hint", text: h }], products: [] });
  if (!guard.ok) return { ok: false, error: guard.error };
  const input = {
    channel: profile(e.ctx.channel),
    look: e.plan.look,
    character_style: e.plan.character_style,
    style: await plannerStyle(projectId, { look: e.plan.look, characterStyle: e.plan.character_style, musicOn: e.plan.music_on, notes: "" }),
    scene: { idx: s.idx, t0: s.t0, t1: s.t1, kind: s.kind, spec: s.spec, description: s.description },
    words: wordsFor(e.ctx.sentences, s.sentence_from, s.sentence_to),
    hint: h,
    plan_id: e.plan.id,
    scene_id: s.id,
    spec_hash: s.spec_hash,
    ...(e.plan.look === "cards" ? { sides: await plannerSides(e.plan.project_id) } : {}),
  };
  const quote = await quoteClaude("scene_redo", { promptChars: REDO_PROMPT_CHARS + JSON.stringify(input).length, maxTokens: REDO_MAX_TOKENS });
  if (!quote.ok) return { ok: false, error: quote.message };
  const r = await startJob({
    type: "llm.scene_redo",
    projectId,
    title: `Planning scene ${s.idx} again`,
    input: {
      ...input,
      model: quote.prices.model,
      prices: { in_per_mtok: quote.prices.inPerMtok, out_per_mtok: quote.prices.outPerMtok, search_per_1000: quote.prices.searchPer1000 },
      usd_inr_rate: e.ctx.settings.usd_inr_rate,
      max_tokens: REDO_MAX_TOKENS,
    },
    keys: ["anthropic_api_key"],
    spend: quote.spend,
    actor: actorOf(me),
  });
  if (!r.ok) return { ok: false, error: r.message };
  return { ok: true, data: { jobId: r.jobId }, message: quote.line };
}

/** Saves a redo into its scene, only if nobody changed the scene meanwhile (its spec hash is unchanged). */
export async function applySceneRedoJob(jobId: string, jobIn?: JobRow, resultIn?: Record<string, unknown>): Promise<boolean> {
  const job = jobIn ?? (await loadJob(jobId));
  if (!job || job.type !== "llm.scene_redo" || job.status !== "done" || !job.project_id) return false;
  const result = resultIn ?? job.result ?? {};
  const plan = await getPlan(job.project_id);
  if (!plan || plan.id !== job.input.plan_id) return false;
  const scenes = await listScenes(plan.id);
  const s = scenes.find((x) => x.id === job.input.scene_id);
  if (!s || s.spec_hash !== job.input.spec_hash) return false;
  const c = cleanScene({ ...result, t0: s.t0, t1: s.t1, chapter_no: s.chapter_no, sentence_from: s.sentence_from, sentence_to: s.sentence_to }, plan.look);
  if (!c) return false;
  const next: EditScene = { ...s, kind: c.kind, spec: c.spec, description: c.description, prompt: c.prompt, needs: c.needs.filter((x) => !(x === "photo" && s.asset_ids.length > 0)) };
  const row = toRow(job.project_id, plan.id, next, null);
  const up = await studioDb()
    .from("scenes")
    .update({ kind: row.kind, spec: row.spec, description: row.description, prompt: row.prompt, needs: row.needs, spec_hash: row.spec_hash, updated_at: row.updated_at })
    .eq("id", s.id)
    .eq("spec_hash", s.spec_hash)
    .select("id");
  if (up.error || !Array.isArray(up.data) || up.data.length === 0) return false;
  await addActivity(job.project_id, null, `Claude planned scene ${s.idx} again.`);
  const ctx = await loadCtx(job.project_id);
  if ("project" in ctx) await refreshPlan(ctx, plan, null);
  return true;
}

export async function onSceneRedoComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  await applySceneRedoJob(job.id, job, result);
}

// ---------------------------------------------------------------- STOP 1

async function planForDecision(projectId: string): Promise<{ ctx: Ctx; plan: PlanRow; lines: string[]; counts: PlanCounts; blocking: string | null } | Fail> {
  const ctx = await loadCtx(projectId);
  if (!("project" in ctx)) return ctx;
  const plan = await getPlan(projectId);
  if (!plan) return { ok: false, error: "There is no scene plan yet." };
  if (plan.status === "planning" || (await planBusy(plan))) return { ok: false, error: "Claude is planning. Wait for it to finish." };
  const scenes = await listScenes(plan.id);
  const { lines, counts } = summaryFor(ctx, plan, scenes);
  const blocking = scenes.length ? blockingReason(checkPlan(ctx, plan.look, scenes).issues) : "There are no scenes yet.";
  return { ctx, plan, lines, counts, blocking };
}

/**
 * Phase A3: the latest plan and everything the automatic scene check (auto/scene-check-core.ts) needs — the same
 * timing, pauses, products and limits the Phase 7 checks use. "waiting" while Claude is still planning.
 */
export async function autoSceneFacts(projectId: string): Promise<{ state: "waiting" } | { state: "failed"; message: string } | { state: "ready"; planId: string; facts: SceneCheckFacts }> {
  const ctx = await loadCtx(projectId);
  if (!("project" in ctx)) return { state: "failed", message: ctx.error.replace(/\.$/, "") };
  const plan = await getPlan(projectId);
  if (!plan) return { state: "failed", message: "There is no scene plan" };
  if (plan.status === "planning" || (await planBusy(plan))) return { state: "waiting" };
  const scenes = await listScenes(plan.id);
  return {
    state: "ready",
    planId: plan.id,
    facts: {
      look: plan.look,
      duration: ctx.duration,
      pauses: ctx.pauses,
      aiClipCap: ctx.settings.ai_clips_per_video,
      products: ctx.products,
      script: ctx.project.script_text ?? "",
      brandTerms: ctx.channel.brand_terms ?? [],
      scenes: scenes.map((x) => ({ idx: x.idx, chapter_no: x.chapter_no, t0: x.t0, t1: x.t1, sentence_from: x.sentence_from, sentence_to: x.sentence_to, kind: x.kind, description: x.description ?? "", spec: x.spec, prompt: x.prompt })),
      sentences: ctx.sentences.map((x) => ({ i: x.i, t0: x.t0, t1: x.t1 })),
      chapters: ctx.chapters.map((c) => ({ no: c.no, title: c.title, t0: c.t0, t1: c.t1 })),
    },
  };
}

/** The character style saved on the video (stick figures unless someone picked another). */
export async function projectCharacterStyle(projectId: string): Promise<CharacterStyle> {
  return characterStyleOf(projectId);
}

/** True when the project has a scene plan (step 4 decisions then go through the plan's checks). */
export async function hasScenePlan(projectId: string): Promise<boolean> {
  return Boolean(await getPlan(projectId));
}

/**
 * Owner only — checked here whatever the screen shows. Red checks block it. Writes STOP 1 with the summary lines.
 * `automatic` (Phase A3, owner rule G5): an automatic video's scene check passed the plan for the owner who started
 * the run. Same path and the same owner-only rule; the approval and step 4 are recorded as "Passed the automatic check".
 */
export async function approveScenePlan(me: Member, projectId: string, automatic?: { summary: string }): Promise<Ok | Fail> {
  if (me.role !== "owner") return { ok: false, error: "Only the owner can approve this. Waiting for the owner." };
  const d = await planForDecision(projectId);
  if (!("ctx" in d)) return d;
  if (d.blocking) return { ok: false, error: d.blocking };
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 4, "approve", me.role);
  if (!check.ok) return check;
  const db = studioDb();
  const now = new Date().toISOString();
  const ins = await db
    .from("approvals")
    .insert({ project_id: projectId, stop_no: 1, decision: "approved", summary_lines: d.lines, comment: automatic ? `${automatic.summary.replace(/\.$/, "")}. ${AUTO_PASSED}` : null, decided_by: me.id });
  if (ins.error) throw new Error("approval not saved");
  await db
    .from("scene_plans")
    .update({
      status: "approved",
      summary_lines: d.lines,
      counts: d.counts,
      approved_counts: d.counts,
      approved_look: d.plan.look,
      // Phase 12: what each scene looked like when approved, for the editor's "Reset this scene".
      approved_scenes: (await listScenes(d.plan.id)).map((x) => ({ id: x.id, kind: x.kind, spec: x.spec, description: x.description, prompt: x.prompt })),
      approved_by: me.id,
      approved_at: now,
      changes_comment: null,
      updated_at: now,
    })
    .eq("id", d.plan.id);
  const actor = actorOf(me);
  if (automatic) {
    await setStep(projectId, 4, "done", `${AUTO_PASSED} (automatic video started by ${actor.name}).\n${d.lines.join("\n")}`, {
      actor,
      activity: `${actor.name}'s automatic video: the scene plan ${AUTO_PASSED.charAt(0).toLowerCase()}${AUTO_PASSED.slice(1)} (${automatic.summary.replace(/\.$/, "")}).`,
    });
    return { ok: true, data: undefined, message: `Scene plan approved. ${AUTO_PASSED}.` };
  }
  await setStep(projectId, 4, "done", `Approved by ${actor.name}.\n${d.lines.join("\n")}`, { actor, activity: activityText(actor.name, 4, "approve") });
  return { ok: true, data: undefined, message: "Scene plan approved." };
}

/** Owner only. Sends the plan back to "Changes asked" with the comment the editors see. */
export async function askSceneChanges(me: Member, projectId: string, comment: string): Promise<Ok | Fail> {
  if (me.role !== "owner") return { ok: false, error: "Only the owner can approve this. Waiting for the owner." };
  const note = (comment ?? "").trim().slice(0, 1000);
  if (!note) return { ok: false, error: "Type what should change." };
  const d = await planForDecision(projectId);
  if (!("ctx" in d)) return d;
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 4, "changes", me.role, note);
  if (!check.ok) return check;
  const db = studioDb();
  const ins = await db.from("approvals").insert({ project_id: projectId, stop_no: 1, decision: "changes", summary_lines: d.lines, comment: note, decided_by: me.id });
  if (ins.error) throw new Error("approval not saved");
  await db.from("scene_plans").update({ status: "changes_asked", changes_comment: note, updated_at: new Date().toISOString() }).eq("id", d.plan.id);
  const actor = actorOf(me);
  await setStep(projectId, 4, "todo", `Changes asked: ${note}`, { actor, activity: activityText(actor.name, 4, "changes", note) });
  return { ok: true, data: undefined, message: "Sent back with your comment." };
}

/** Editors (and the owner): "Send to owner for approval". Red checks block it; the video shows in the owner's "Needs you". */
export async function sendScenePlan(me: Member, projectId: string): Promise<Ok | Fail> {
  const d = await planForDecision(projectId);
  if (!("ctx" in d)) return d;
  if (d.blocking) return { ok: false, error: d.blocking };
  const steps = await getSteps(projectId);
  const s4 = steps.find((s) => s.step_no === 4);
  const db = studioDb();
  const actor = actorOf(me);
  if (s4?.state !== "needs_owner") {
    const check = checkAction(steps, 4, "send", me.role);
    if (!check.ok) return check;
  }
  await db.from("scene_plans").update({ status: "awaiting_owner", summary_lines: d.lines, counts: d.counts, updated_at: new Date().toISOString() }).eq("id", d.plan.id);
  await setStep(projectId, 4, "needs_owner", d.lines.join("\n"), { actor, activity: activityText(actor.name, 4, "send") });
  return { ok: true, data: undefined, message: "Sent to the owner." };
}
