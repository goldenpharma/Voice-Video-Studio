import "server-only";
import { pretendScope } from "@/lib/selftest/pretend";
import { studioDb } from "@/lib/supabase/service";
import { startJob, loadJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { isActive, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { getProject } from "@/lib/projects";
import { getChannelById } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { budgetStatus } from "@/lib/budget";
import { secretStatus } from "@/lib/secrets";
import { guardContent } from "@/lib/content-check-server";
import { productTerms } from "@/lib/content-check";
import { getPlan, listScenes, type SceneRow } from "@/lib/scenes";
import { signedUrlFor } from "@/lib/voiceovers";
import { addActivity, type Actor } from "@/lib/steps";
import { isStudioPath } from "@/lib/media-paths";
import type { Member } from "@/lib/members";
import { markUsesAi } from "@/lib/uses-ai";

export { markUsesAi };
import {
  PAST_RESULTS,
  STYLE_SLUG_RE,
  assemblePrompt,
  batchFit,
  budgetNote,
  clipCapState,
  clipCost,
  clipSeconds,
  countsAsAttempt,
  pickStyle,
  pictureCost,
  type BudgetNote,
  type ClipCapState,
  type StylePreset,
} from "@/lib/ai-core";

/**
 * Phase 11 — AI pictures and AI clips (RunPod) on the app side. The worker makes the files; this file checks the rules
 * first, every time, whatever the screen shows:
 * - rule 4: the ₹ cost is reserved on the paid meter before anything is sent (startJob → reserveSpend), stopping at the
 *   cap; the worker reports what was really spent, so a batch that stops early gives the unused part back;
 * - rule 5: clips used in this video's scenes ≤ the owner's limit, and paid clip attempts ≤ the attempts limit;
 * - rule 2: a prompt naming a real product is refused (the scene can be switched to a photo);
 * - content rules: checked here and again on the worker. There is no check of any kind for people, faces or animals.
 * Pictures attach to their scene by themselves; a clip waits for "Use".
 */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data: T; message?: string };
const no = (error: string): Fail => ({ ok: false, error });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

function num(v: unknown): number | null {
  const x = Number(v);
  return v === null || v === undefined || !Number.isFinite(x) ? null : x;
}

export type GenerationRow = {
  id: string;
  project_id: string;
  scene_id: string | null;
  kind: "picture" | "clip" | "music";
  provider: string;
  model: string;
  style_slug: string | null;
  prompt_member: string;
  prompt_sent: string;
  seconds: number | null;
  seed: number | null;
  start_asset_id: string | null;
  status: "queued" | "running" | "done" | "failed" | "refused";
  asset_id: string | null;
  cost_usd: number | null;
  cost_inr: number | null;
  ledger_id: string | null;
  job_id: string | null;
  created_by: string | null;
  created_at: string;
};
const GEN_COLUMNS = "id, project_id, scene_id, kind, provider, model, style_slug, prompt_member, prompt_sent, seconds, seed, start_asset_id, status, asset_id, cost_usd, cost_inr, ledger_id, job_id, created_by, created_at";

// ---------------------------------------------------------------- styles, prices, connection

export async function listStyles(): Promise<StylePreset[]> {
  const { data, error } = await studioDb().from("style_presets").select("slug, name, wording, seed_wording, sample_path, enabled, sort").order("sort", { ascending: true });
  if (error) throw new Error("Could not read the styles");
  return ((data ?? []) as StylePreset[]).map((s) => ({ ...s, sort: Number(s.sort) || 0 }));
}

export async function aiPrices(): Promise<{ pictureUsd: number; clipUsdPerSecond: number; rate: number }> {
  const [{ data }, settings] = await Promise.all([studioDb().from("price_table").select("key, price_usd").in("key", ["runpod.image", "runpod.video_second"]), getSettings()]);
  const rows = (data ?? []) as { key: string; price_usd: number | null }[];
  const get = (k: string, d: number) => num(rows.find((r) => r.key === k)?.price_usd) ?? d;
  return { pictureUsd: get("runpod.image", 0.005), clipUsdPerSecond: get("runpod.video_second", 0.06), rate: settings.usd_inr_rate };
}

export async function runpodConnected(): Promise<boolean> {
  // Self-test in pretend mode: the worker paints with its free mock, no key needed (Phase 17).
  if (pretendScope()) return true;
  try {
    return (await secretStatus()).some((s) => s.name === "runpod_api_key" && s.connected);
  } catch {
    return false;
  }
}

export type MoneyView = BudgetNote & { percent: number; spentInr: number; capInr: number | null; leftInr: number | null };

export async function moneyView(): Promise<MoneyView> {
  const b = await budgetStatus("paid");
  const note = budgetNote(b.level, b.percent);
  return { ...note, percent: b.percent, spentInr: b.spentInr, capInr: b.capInr, leftInr: b.capInr === null ? null : Math.max(0, b.capInr - b.spentInr) };
}

// ---------------------------------------------------------------- loading a scene

type SceneCtx = {
  project: NonNullable<Awaited<ReturnType<typeof getProject>>> & { painted_style_slug?: string | null };
  planId: string;
  scenes: SceneRow[];
  scene: SceneRow;
  products: string[];
};

async function paintedStyleOf(projectId: string): Promise<string | null> {
  const { data } = await studioDb().from("projects").select("painted_style_slug").eq("id", projectId).maybeSingle();
  const v = (data as { painted_style_slug?: string | null } | null)?.painted_style_slug;
  return typeof v === "string" && v ? v : null;
}

async function loadScene(projectId: string, sceneId: string, kind: "ai_picture" | "ai_clip"): Promise<SceneCtx | Fail> {
  if (!UUID_RE.test(projectId) || !UUID_RE.test(sceneId)) return no("That scene is not here.");
  const project = await getProject(projectId);
  if (!project) return no("That video is not here.");
  if (project.archived_at) return no("This video is archived. Restore it first.");
  const plan = await getPlan(projectId);
  if (!plan) return no("Plan the scenes first.");
  const scenes = await listScenes(plan.id);
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) return no("That scene is not here. Reload the page.");
  if (scene.kind !== kind) return no(kind === "ai_picture" ? "This scene is not an AI picture. Save it as an AI picture first." : "This scene is not an AI clip. Save it as an AI clip first.");
  const channel = await getChannelById(project.channel_id);
  const products = productTerms(channel?.brand_terms ?? [], project.script_text ?? "");
  return { project: { ...project, painted_style_slug: await paintedStyleOf(projectId) }, planId: plan.id, scenes, scene, products };
}

function promptOf(scene: SceneRow): string {
  const p = scene.spec?.prompt ?? scene.prompt ?? "";
  return String(p).trim().slice(0, 1000);
}

// ---------------------------------------------------------------- clip limits (rule 5)

async function clipUse(projectId: string, scenes: SceneRow[], sceneId: string): Promise<{ usedElsewhere: number; usedHere: boolean; attempts: number }> {
  const ids = scenes.map((s) => s.id);
  const [{ data: sa }, { data: gens }] = await Promise.all([
    studioDb().from("scene_assets").select("scene_id, asset_id").eq("project_id", projectId),
    studioDb().from("ai_generations").select("kind, status, cost_inr").eq("project_id", projectId).eq("kind", "clip"),
  ]);
  const rows = ((sa ?? []) as { scene_id: string; asset_id: string | null }[]).filter((r) => r.asset_id && ids.includes(r.scene_id));
  const assetIds = [...new Set(rows.map((r) => r.asset_id!))];
  let clipIds = new Set<string>();
  if (assetIds.length) {
    const { data } = await studioDb().from("assets").select("id, kind").in("id", assetIds);
    clipIds = new Set(((data ?? []) as { id: string; kind: string }[]).filter((a) => a.kind === "ai_clip").map((a) => a.id));
  }
  const kinds = new Map(scenes.map((s) => [s.id, s.kind]));
  const using = rows.filter((r) => clipIds.has(r.asset_id!) && kinds.get(r.scene_id) === "ai_clip");
  const attempts = ((gens ?? []) as { kind: string; status: string; cost_inr: number | null }[]).filter(countsAsAttempt).length;
  return { usedElsewhere: new Set(using.filter((r) => r.scene_id !== sceneId).map((r) => r.scene_id)).size, usedHere: using.some((r) => r.scene_id === sceneId), attempts };
}

export async function clipCapFor(projectId: string, scenes: SceneRow[], sceneId: string): Promise<ClipCapState> {
  const [use, settings] = await Promise.all([clipUse(projectId, scenes, sceneId), getSettings()]);
  return clipCapState({ cap: settings.ai_clips_per_video, attemptCap: settings.ai_clip_attempts_per_video, ...use });
}

/**
 * Phase 11 fix (rule 5): the attempts check and the insert are two steps, so two tabs could both pass at "2 of 3".
 * After the row is written, the clip attempts are counted again in a fixed order (oldest first, then id): this request
 * may go only if its own row is inside the allowance. Otherwise the row is marked refused (it costs nothing and does
 * not count) and the cap message is returned before anything is sent.
 */
async function clipAttemptStillAllowed(projectId: string, genId: string): Promise<boolean> {
  const settings = await getSettings();
  const { data } = await studioDb().from("ai_generations").select("id, kind, status, cost_inr, created_at").eq("project_id", projectId).eq("kind", "clip");
  const rows = ((data ?? []) as { id: string; kind: string; status: string; cost_inr: number | null; created_at: string }[])
    .filter(countsAsAttempt)
    .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || a.id.localeCompare(b.id));
  const rank = rows.findIndex((r) => r.id === genId);
  return rank >= 0 && rank < Math.max(0, Math.floor(settings.ai_clip_attempts_per_video));
}

// ---------------------------------------------------------------- generations

async function insertGeneration(row: Partial<GenerationRow>): Promise<GenerationRow> {
  const { data, error } = await studioDb().from("ai_generations").insert(row).select(GEN_COLUMNS).single();
  if (error || !data) throw new Error("Could not save the AI request");
  return data as GenerationRow;
}

async function patchGenerations(ids: string[], patch: Partial<GenerationRow>): Promise<void> {
  if (!ids.length) return;
  await studioDb().from("ai_generations").update(patch).in("id", ids);
}

/** Generations still marked queued/running whose job has ended badly become failed (callbacks only report good ends). */
async function syncGenerations(gens: GenerationRow[]): Promise<GenerationRow[]> {
  const open = gens.filter((g) => (g.status === "queued" || g.status === "running") && g.job_id);
  const jobs = new Map<string, JobRow | null>();
  for (const g of open) if (!jobs.has(g.job_id!)) jobs.set(g.job_id!, await loadJob(g.job_id!).catch(() => null));
  const out: GenerationRow[] = [];
  for (const g of gens) {
    const j = g.job_id ? jobs.get(g.job_id) : undefined;
    if (j && !isActive(j.status) && j.status !== "done") {
      await patchGenerations([g.id], { status: "failed" });
      out.push({ ...g, status: "failed" });
    } else if (j && j.status === "done") {
      await onAiComplete(j, (j.result ?? {}) as Record<string, unknown>).catch(() => null);
      const { data } = await studioDb().from("ai_generations").select(GEN_COLUMNS).eq("id", g.id).maybeSingle();
      out.push((data as GenerationRow | null) ?? g);
    } else out.push(g);
  }
  return out;
}

// ---------------------------------------------------------------- the panel

export type ResultView = { id: string; status: GenerationRow["status"]; assetId: string | null; previewUrl: string | null; fileUrl: string | null; inUse: boolean; createdAt: string; costInr: number | null };

export type AiPanelView = {
  kind: "ai_picture" | "ai_clip";
  connected: boolean;
  isOwner: boolean;
  styles: Pick<StylePreset, "slug" | "name" | "enabled" | "sample_path">[];
  style: string | null;
  money: MoneyView;
  pictureCostInr: number;
  clipCostInr: number;
  clipSecondsDefault: number;
  clipUsdPerSecond: number;
  usdInrRate: number;
  clipCap: ClipCapState | null;
  results: ResultView[];
  job: JobView | null;
  startOptions: { assetId: string; label: string }[];
};

export async function aiPanelView(me: Member, projectId: string, sceneId: string): Promise<AiPanelView | Fail> {
  if (!UUID_RE.test(projectId) || !UUID_RE.test(sceneId)) return no("That scene is not here.");
  const plan = await getPlan(projectId);
  if (!plan) return no("Plan the scenes first.");
  const scenes = await listScenes(plan.id);
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) return no("That scene is not here. Reload the page.");
  const kind = scene.kind === "ai_clip" ? "ai_clip" : "ai_picture";
  const [connected, styles, money, prices, painted] = await Promise.all([runpodConnected(), listStyles(), moneyView(), aiPrices(), paintedStyleOf(projectId)]);
  const { data: genData } = await studioDb()
    .from("ai_generations")
    .select(GEN_COLUMNS)
    .eq("project_id", projectId)
    .eq("scene_id", sceneId)
    .eq("kind", kind === "ai_clip" ? "clip" : "picture")
    .order("created_at", { ascending: false })
    .limit(12);
  const gens = await syncGenerations((genData ?? []) as GenerationRow[]);
  const { data: slot } = await studioDb().from("scene_assets").select("asset_id").eq("scene_id", sceneId).eq("slot", "main").maybeSingle();
  const inUse = (slot as { asset_id: string | null } | null)?.asset_id ?? null;
  const assetIds = gens.map((g) => g.asset_id).filter((x): x is string => Boolean(x));
  const assets = new Map<string, { path: string | null; preview_path: string | null }>();
  if (assetIds.length) {
    const { data } = await studioDb().from("assets").select("id, path, preview_path").in("id", assetIds);
    for (const a of (data ?? []) as { id: string; path: string | null; preview_path: string | null }[]) assets.set(a.id, a);
  }
  const shown = gens.filter((g) => g.status !== "refused").slice(0, PAST_RESULTS);
  const results: ResultView[] = [];
  for (const g of shown) {
    const a = g.asset_id ? assets.get(g.asset_id) : undefined;
    results.push({
      id: g.id,
      status: g.status,
      assetId: g.asset_id,
      previewUrl: a ? await signedUrlFor(a.preview_path ?? a.path) : null,
      fileUrl: a && kind === "ai_clip" ? await signedUrlFor(a.path) : null,
      inUse: Boolean(g.asset_id && g.asset_id === inUse),
      createdAt: g.created_at,
      costInr: num(g.cost_inr),
    });
  }
  const running = gens.find((g) => (g.status === "queued" || g.status === "running") && g.job_id);
  const job = running ? await loadJob(running.job_id!).catch(() => null) : null;
  const seconds = clipSeconds(scene.spec?.seconds ?? undefined);
  const style = pickStyle(styles, scene.spec?.style, painted);
  // "Start from this picture": AI pictures and photos already attached to this scene or used anywhere in this video.
  let startOptions: AiPanelView["startOptions"] = [];
  if (kind === "ai_clip") {
    const { data } = await studioDb().from("assets").select("id, kind, title, fetch_state").eq("project_id", projectId).in("kind", ["ai_picture", "photo"]).eq("fetch_state", "ready").order("created_at", { ascending: false }).limit(20);
    startOptions = ((data ?? []) as { id: string; kind: string; title: string }[]).map((a) => ({ assetId: a.id, label: `${a.kind === "photo" ? "Photo" : "AI picture"}: ${a.title || a.id.slice(0, 8)}`.slice(0, 120) }));
  }
  return {
    kind,
    connected,
    isOwner: me.role === "owner",
    styles: styles.map((s) => ({ slug: s.slug, name: s.name, enabled: s.enabled, sample_path: s.sample_path })),
    style: style?.slug ?? null,
    money,
    pictureCostInr: pictureCost(prices.pictureUsd, prices.rate).inr,
    clipCostInr: clipCost(seconds, prices.clipUsdPerSecond, prices.rate).inr,
    clipSecondsDefault: seconds,
    clipUsdPerSecond: prices.clipUsdPerSecond,
    usdInrRate: prices.rate,
    clipCap: kind === "ai_clip" ? await clipCapFor(projectId, scenes, sceneId) : null,
    results,
    job: job && isActive(job.status) ? toView(job) : null,
    startOptions,
  };
}

// ---------------------------------------------------------------- paint one picture / paint all missing

type PictureItem = { generation_id: string; scene_id: string; prompt: string };

async function sendPictures(me: Member, c: { projectId: string; products: string[]; title: string }, items: PictureItem[], gens: GenerationRow[], costInr: number, costUsd: number): Promise<Ok<{ jobId: string }> | Fail> {
  const [settings, prices] = await Promise.all([getSettings(), aiPrices()]);
  const r = await startJob({
    type: "ai.picture",
    projectId: c.projectId,
    title: c.title,
    input: { items, products: c.products, price_usd: prices.pictureUsd, usd_inr_rate: prices.rate, endpoints: { image: settings.runpod_image_endpoint } },
    keys: ["runpod_api_key"],
    spend: { meter: "paid", provider: "runpod", action: "runpod.image", amountInr: Math.round(costInr * 100) / 100, amountUsd: Math.round(costUsd * 100000) / 100000 },
    actor: actorOf(me),
  });
  if (!r.ok) {
    await patchGenerations(
      gens.map((g) => g.id),
      { status: "failed" },
    );
    return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  }
  const job = await loadJob(r.jobId).catch(() => null);
  await patchGenerations(
    gens.map((g) => g.id),
    { job_id: r.jobId, ledger_id: job?.ledger_id ?? null, status: "running" },
  );
  return { ok: true, data: { jobId: r.jobId } };
}

/** "Paint with AI" / "Paint again" for one scene (any member). Cost shown first and reserved (rule 4). */
export async function paintPicture(me: Member, projectId: string, sceneId: string): Promise<Ok<{ jobId: string }> | Fail> {
  const c = await loadScene(projectId, sceneId, "ai_picture");
  if ("ok" in c) return c;
  const prompt = promptOf(c.scene);
  if (prompt.length < 3) return no("Describe what to show first.");
  if (!(await runpodConnected())) return no(NOT_CONNECTED_MESSAGE);
  const guard = await guardContent({ projectId, memberId: me.id, fields: [{ where: "AI picture prompt", text: prompt, ai: true }], products: c.products });
  if (!guard.ok) return no(guard.error);
  const [styles, prices, settings] = await Promise.all([listStyles(), aiPrices(), getSettings()]);
  const style = pickStyle(styles, c.scene.spec?.style, c.project.painted_style_slug ?? null);
  const cost = pictureCost(prices.pictureUsd, prices.rate);
  const gen = await insertGeneration({
    project_id: projectId,
    scene_id: sceneId,
    kind: "picture",
    provider: "runpod",
    model: settings.runpod_image_endpoint,
    style_slug: style?.slug ?? null,
    prompt_member: prompt,
    prompt_sent: assemblePrompt(style?.wording, prompt),
    status: "queued",
    created_by: me.id,
  });
  const r = await sendPictures(me, { projectId, products: c.products, title: `Painting scene ${c.scene.idx}` }, [{ generation_id: gen.id, scene_id: sceneId, prompt: gen.prompt_sent }], [gen], cost.inr, cost.usd);
  if (!r.ok) return r;
  return { ...r, message: "Painting — about 20 seconds." };
}

export type PaintAllQuote = { missing: number; unitInr: number; totalInr: number; fits: number; leftInr: number | null; connected: boolean; budget: BudgetNote };

async function pictureState(projectId: string): Promise<{ scenes: SceneRow[]; painted: Set<string>; running: Set<string> } | null> {
  const plan = await getPlan(projectId);
  if (!plan) return null;
  const scenes = (await listScenes(plan.id)).filter((s) => s.kind === "ai_picture");
  if (!scenes.length) return { scenes, painted: new Set(), running: new Set() };
  const { data } = await studioDb().from("scene_assets").select("scene_id, asset_id").eq("project_id", projectId).eq("slot", "main");
  const filled = ((data ?? []) as { scene_id: string; asset_id: string | null }[]).filter((r) => r.asset_id);
  const ids = [...new Set(filled.map((r) => r.asset_id!))];
  const ok = new Set<string>();
  if (ids.length) {
    const { data: a } = await studioDb().from("assets").select("id, kind, fetch_state").in("id", ids);
    for (const x of (a ?? []) as { id: string; kind: string; fetch_state: string }[]) if (x.kind === "ai_picture" && x.fetch_state === "ready") ok.add(x.id);
  }
  const painted = new Set(filled.filter((r) => ok.has(r.asset_id!)).map((r) => r.scene_id));
  const { data: busy } = await studioDb().from("ai_generations").select("scene_id").eq("project_id", projectId).eq("kind", "picture").in("status", ["queued", "running"]);
  const running = new Set(((busy ?? []) as { scene_id: string | null }[]).map((b) => b.scene_id).filter((x): x is string => Boolean(x)));
  return { scenes, painted, running };
}

/** AI picture scenes with no painted picture attached and none being painted now. */
async function missingPictureScenes(projectId: string): Promise<{ scenes: SceneRow[] } | null> {
  const st = await pictureState(projectId);
  if (!st) return null;
  return { scenes: st.scenes.filter((s) => !st.painted.has(s.id) && !st.running.has(s.id)) };
}

export async function paintAllQuote(projectId: string): Promise<PaintAllQuote> {
  const [m, prices, money, connected] = await Promise.all([missingPictureScenes(projectId), aiPrices(), moneyView(), runpodConnected()]);
  const unit = pictureCost(prices.pictureUsd, prices.rate).inr;
  const missing = m?.scenes.length ?? 0;
  return { missing, unitInr: unit, totalInr: Math.round(missing * unit * 100) / 100, fits: batchFit(missing, unit, money.leftInr), leftInr: money.leftInr, connected, budget: { level: money.level, line: money.line } };
}

/** "Paint all missing" (one confirm showing the total). Stops at the budget: only what fits this month is sent. */
export async function paintAllMissing(me: Member, projectId: string): Promise<Ok<{ jobId: string; sent: number; left: number }> | Fail> {
  if (!UUID_RE.test(projectId)) return no("That video is not here.");
  const project = await getProject(projectId);
  if (!project) return no("That video is not here.");
  if (project.archived_at) return no("This video is archived. Restore it first.");
  if (!(await runpodConnected())) return no(NOT_CONNECTED_MESSAGE);
  const m = await missingPictureScenes(projectId);
  if (!m) return no("Plan the scenes first.");
  if (!m.scenes.length) return no("Every AI picture is painted.");
  const channel = await getChannelById(project.channel_id);
  const products = productTerms(channel?.brand_terms ?? [], project.script_text ?? "");
  const [styles, prices, settings, money, painted] = await Promise.all([listStyles(), aiPrices(), getSettings(), moneyView(), paintedStyleOf(projectId)]);
  const unit = pictureCost(prices.pictureUsd, prices.rate);
  // Scenes whose prompt is empty or breaks a rule are skipped (named in the message), never sent.
  const ready: SceneRow[] = [];
  const skipped: number[] = [];
  for (const s of m.scenes) {
    const prompt = promptOf(s);
    const g = prompt.length >= 3 ? await guardContent({ projectId, memberId: me.id, fields: [{ where: `scene ${s.idx} prompt`, text: prompt, ai: true }], products }) : { ok: false as const };
    if (g.ok) ready.push(s);
    else skipped.push(s.idx);
  }
  const fits = batchFit(ready.length, unit.inr, money.leftInr);
  if (fits <= 0) return no("This month's budget is used up, so no pictures were painted. The owner can raise the limit in Settings.");
  const take = ready.slice(0, Math.min(fits, 300));
  const gens: GenerationRow[] = [];
  const items: PictureItem[] = [];
  for (const s of take) {
    const prompt = promptOf(s);
    const style = pickStyle(styles, s.spec?.style, painted);
    const g = await insertGeneration({ project_id: projectId, scene_id: s.id, kind: "picture", provider: "runpod", model: settings.runpod_image_endpoint, style_slug: style?.slug ?? null, prompt_member: prompt, prompt_sent: assemblePrompt(style?.wording, prompt), status: "queued", created_by: me.id });
    gens.push(g);
    items.push({ generation_id: g.id, scene_id: s.id, prompt: g.prompt_sent });
  }
  // Phase 11 fix: two "Paint all missing" presses at once must not paint the same scene twice. After writing the
  // requests, a scene that already has an older picture request still in flight is dropped from this batch.
  if (gens.length) {
    const { data: live } = await studioDb().from("ai_generations").select("id, scene_id, status, created_at").eq("project_id", projectId).eq("kind", "picture").in("status", ["queued", "running"]);
    const rows = ((live ?? []) as { id: string; scene_id: string | null; created_at: string }[]).sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || a.id.localeCompare(b.id));
    const first = new Map<string, string>();
    for (const x of rows) if (x.scene_id && !first.has(x.scene_id)) first.set(x.scene_id, x.id);
    const dup = gens.filter((g) => g.scene_id && first.get(g.scene_id) !== g.id).map((g) => g.id);
    if (dup.length) {
      await patchGenerations(dup, { status: "refused" });
      const keep = new Set(gens.map((g) => g.id).filter((id) => !dup.includes(id)));
      gens.splice(0, gens.length, ...gens.filter((g) => keep.has(g.id)));
      items.splice(0, items.length, ...items.filter((i) => keep.has(i.generation_id)));
      take.splice(0, take.length, ...take.filter((s) => gens.some((g) => g.scene_id === s.id)));
    }
    if (!gens.length) return no("These pictures are already being painted.");
  }
  const r = await sendPictures(me, { projectId, products, title: `Painting ${take.length} AI picture${take.length === 1 ? "" : "s"}` }, items, gens, unit.inr * take.length, unit.usd * take.length);
  if (!r.ok) return r;
  const left = m.scenes.length - take.length;
  const parts = [`Painting ${take.length} picture${take.length === 1 ? "" : "s"}.`];
  if (ready.length > take.length) parts.push(`${ready.length - take.length} more would go over this month's budget, so they were not sent.`);
  if (skipped.length) parts.push(`Skipped scene${skipped.length === 1 ? "" : "s"} ${skipped.slice(0, 8).join(", ")} — fix the prompt first.`);
  await addActivity(projectId, me.id, `${me.display_name || me.email} started painting ${take.length} AI picture${take.length === 1 ? "" : "s"}.`).catch(() => null);
  return { ok: true, data: { jobId: r.data.jobId, sent: take.length, left }, message: parts.join(" ") };
}

// ---------------------------------------------------------------- AI clips

/** "Make AI clip" (any member; always confirmed on screen). Rule 5 limits and the cost reserve are checked here. */
export async function makeClip(me: Member, projectId: string, sceneId: string, opts: { seconds?: number; startAssetId?: string | null }): Promise<Ok<{ jobId: string }> | Fail> {
  const c = await loadScene(projectId, sceneId, "ai_clip");
  if ("ok" in c) return c;
  const prompt = promptOf(c.scene);
  if (prompt.length < 3) return no("Describe what the clip shows first.");
  if (!(await runpodConnected())) return no(NOT_CONNECTED_MESSAGE);
  const guard = await guardContent({ projectId, memberId: me.id, fields: [{ where: "AI clip prompt", text: prompt, ai: true }], products: c.products });
  if (!guard.ok) return no(guard.error);
  const cap = await clipCapFor(projectId, c.scenes, sceneId);
  if (!cap.canMake) return no(cap.reason!);
  const seconds = clipSeconds(opts.seconds ?? c.scene.spec?.seconds);
  const [styles, prices, settings] = await Promise.all([listStyles(), aiPrices(), getSettings()]);
  const style = pickStyle(styles, c.scene.spec?.style, c.project.painted_style_slug ?? null);
  const cost = clipCost(seconds, prices.clipUsdPerSecond, prices.rate);
  let startPath: string | null = null;
  let startId: string | null = null;
  const wantStart = opts.startAssetId ?? (typeof c.scene.spec?.start_asset_id === "string" ? c.scene.spec.start_asset_id : null);
  if (wantStart) {
    if (!UUID_RE.test(wantStart)) return no("That start picture is not here.");
    const { data } = await studioDb().from("assets").select("id, project_id, kind, path, fetch_state").eq("id", wantStart).maybeSingle();
    const a = data as { id: string; project_id: string | null; kind: string; path: string | null; fetch_state: string } | null;
    if (!a || a.project_id !== projectId || !["ai_picture", "photo"].includes(a.kind) || a.fetch_state !== "ready" || !a.path || !isStudioPath(a.path)) return no("That start picture is not here any more. Pick another or make the clip without one.");
    startPath = a.path;
    startId = a.id;
  }
  const gen = await insertGeneration({
    project_id: projectId,
    scene_id: sceneId,
    kind: "clip",
    provider: "runpod",
    model: startPath ? settings.runpod_i2v_endpoint : settings.runpod_t2v_endpoint,
    style_slug: style?.slug ?? null,
    prompt_member: prompt,
    prompt_sent: assemblePrompt(style?.wording, prompt),
    seconds,
    start_asset_id: startId,
    status: "queued",
    created_by: me.id,
  });
  if (!(await clipAttemptStillAllowed(projectId, gen.id))) {
    await patchGenerations([gen.id], { status: "refused" });
    const again = await clipCapFor(projectId, c.scenes, sceneId);
    return no(again.reason ?? `This video has used its ${(await getSettings()).ai_clip_attempts_per_video} paid clip attempts.`);
  }
  const r = await startJob({
    type: "ai.clip",
    projectId,
    title: `Making an AI clip for scene ${c.scene.idx}`,
    input: {
      generation_id: gen.id,
      scene_id: sceneId,
      prompt: gen.prompt_sent,
      seconds,
      products: c.products,
      price_usd_per_second: prices.clipUsdPerSecond,
      usd_inr_rate: prices.rate,
      endpoints: { t2v: settings.runpod_t2v_endpoint, i2v: settings.runpod_i2v_endpoint },
    },
    files: startPath ? { start: startPath } : undefined,
    keys: ["runpod_api_key"],
    spend: { meter: "paid", provider: "runpod", action: "runpod.video", amountInr: cost.inr, amountUsd: cost.usd },
    actor: actorOf(me),
  });
  if (!r.ok) {
    await patchGenerations([gen.id], { status: "failed" });
    return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  }
  const job = await loadJob(r.jobId).catch(() => null);
  await patchGenerations([gen.id], { job_id: r.jobId, ledger_id: job?.ledger_id ?? null, status: "running" });
  return { ok: true, data: { jobId: r.jobId }, message: "Making the AI clip — this can take a few minutes." };
}

// ---------------------------------------------------------------- use / remove

async function attach(projectId: string, sceneId: string, assetId: string, memberId: string | null): Promise<void> {
  const now = new Date().toISOString();
  await studioDb().from("scene_assets").upsert({ scene_id: sceneId, slot: "main", project_id: projectId, asset_id: assetId, state: "attached", created_by: memberId, updated_at: now }, { onConflict: "scene_id,slot" });
  await studioDb().from("scenes").update({ asset_ids: [assetId], updated_at: now }).eq("id", sceneId).eq("project_id", projectId);
}

/** "Use" a past result (pictures: click a thumbnail; clips: the Use button). A clip counts against the per-video limit. */
export async function pickResult(me: Member, projectId: string, sceneId: string, generationId: string): Promise<Ok | Fail> {
  if (!UUID_RE.test(generationId)) return no("That result is not here.");
  const { data } = await studioDb().from("ai_generations").select(GEN_COLUMNS).eq("id", generationId).maybeSingle();
  const g = data as GenerationRow | null;
  if (!g || g.project_id !== projectId || g.scene_id !== sceneId || g.status !== "done" || !g.asset_id) return no("That result is not here.");
  const c = await loadScene(projectId, sceneId, g.kind === "clip" ? "ai_clip" : "ai_picture");
  if ("ok" in c) return c;
  if (g.kind === "clip") {
    const use = await clipUse(projectId, c.scenes, sceneId);
    const settings = await getSettings();
    if (!use.usedHere && use.usedElsewhere >= settings.ai_clips_per_video) {
      const cap = settings.ai_clips_per_video;
      return no(cap === 0 ? "AI clips are switched off for videos (limit 0). Ask the owner to raise the limit." : `This video already has its ${cap} AI clip${cap === 1 ? "" : "s"}. Remove it or ask the owner to raise the limit.`);
    }
  }
  const before = g.kind === "clip" ? await studioDb().from("scene_assets").select("asset_id").eq("scene_id", sceneId).eq("slot", "main").maybeSingle() : null;
  await attach(projectId, sceneId, g.asset_id, me.id);
  if (g.kind === "clip") {
    // Phase 11 fix (rule 5): two "Use" presses at once could both pass the check above. Count again after attaching;
    // over the limit → put the scene back as it was and refuse.
    const [use, settings] = await Promise.all([clipUse(projectId, c.scenes, sceneId), getSettings()]);
    if (use.usedElsewhere + 1 > settings.ai_clips_per_video) {
      const prev = (before?.data as { asset_id: string | null } | null)?.asset_id ?? null;
      if (prev) await attach(projectId, sceneId, prev, me.id);
      else {
        await studioDb().from("scene_assets").delete().eq("scene_id", sceneId).eq("project_id", projectId).eq("slot", "main");
        await studioDb().from("scenes").update({ asset_ids: [], updated_at: new Date().toISOString() }).eq("id", sceneId).eq("project_id", projectId);
      }
      const cap = settings.ai_clips_per_video;
      return no(cap === 0 ? "AI clips are switched off for videos (limit 0). Ask the owner to raise the limit." : `This video already has its ${cap} AI clip${cap === 1 ? "" : "s"}. Remove it or ask the owner to raise the limit.`);
    }
  }
  await markUsesAi(projectId);
  return { ok: true, data: undefined, message: g.kind === "clip" ? `Scene ${c.scene.idx} uses this clip.` : `Scene ${c.scene.idx} uses this picture.` };
}

/** "Remove": the scene goes back to not painted (the result stays in the list until its file is deleted by the 10-day cleanup). */
export async function removeResult(me: Member, projectId: string, sceneId: string): Promise<Ok | Fail> {
  if (!UUID_RE.test(projectId) || !UUID_RE.test(sceneId)) return no("That scene is not here.");
  const project = await getProject(projectId);
  if (!project || project.archived_at) return no("That video is not here, or it is archived.");
  await studioDb().from("scene_assets").delete().eq("scene_id", sceneId).eq("project_id", projectId).eq("slot", "main");
  await studioDb().from("scenes").update({ asset_ids: [], updated_at: new Date().toISOString() }).eq("id", sceneId).eq("project_id", projectId);
  return { ok: true, data: undefined, message: "Removed from the scene." };
}

// ---------------------------------------------------------------- Settings → RunPod → Test (free)

export async function testRunpodKey(me: Member): Promise<Ok<{ jobId: string }> | Fail> {
  if (me.role !== "owner") return no("Only the owner can test keys.");
  if (!(await runpodConnected())) return no(NOT_CONNECTED_MESSAGE);
  const settings = await getSettings();
  const r = await startJob({ type: "ai.key_test", title: "Testing the RunPod key", input: { endpoints: { image: settings.runpod_image_endpoint } }, keys: ["runpod_api_key"], actor: actorOf(me) });
  if (!r.ok) return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  return { ok: true, data: { jobId: r.jobId } };
}

// ---------------------------------------------------------------- worker results

function genIdOf(v: unknown): string | null {
  return typeof v === "string" && UUID_RE.test(v) ? v : null;
}

async function saveAsset(job: JobRow, g: GenerationRow, item: Record<string, unknown>, kind: "ai_picture" | "ai_clip"): Promise<string | null> {
  if (g.asset_id) return g.asset_id;
  const path = typeof item.path === "string" && isStudioPath(item.path) ? item.path : null;
  if (!path) return null;
  const preview = typeof item.preview_path === "string" && isStudioPath(item.preview_path) ? item.preview_path : null;
  const { data } = await studioDb()
    .from("assets")
    .insert({
      project_id: g.project_id,
      kind,
      source: "ai",
      title: g.prompt_member.slice(0, 120),
      author: "",
      licence: "AI-generated",
      credit_line: "",
      width: num(item.width) ? Math.round(num(item.width)!) : null,
      height: num(item.height) ? Math.round(num(item.height)!) : null,
      duration_seconds: num(item.duration_seconds),
      fps: num(item.fps),
      gate: "pass",
      path,
      preview_path: preview,
      treatment: "full",
      for_scene_id: g.scene_id,
      for_slot: "main",
      fetch_state: "ready",
      job_id: job.id,
      created_by: g.created_by ?? job.created_by ?? null,
    })
    .select("id")
    .single();
  return (data as { id: string } | null)?.id ?? null;
}

/** Stores what the worker made: an asset per picture / clip; pictures attach to their scene by themselves. */
export async function onAiComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  if (!job.project_id || job.type === "ai.key_test") return;
  const items = job.type === "ai.picture" ? (Array.isArray(result.items) ? (result.items as Record<string, unknown>[]) : []) : [result];
  let made = 0;
  for (const it of items) {
    const id = genIdOf(it.generation_id);
    if (!id) continue;
    const { data } = await studioDb().from("ai_generations").select(GEN_COLUMNS).eq("id", id).maybeSingle();
    const g = data as GenerationRow | null;
    if (!g || g.project_id !== job.project_id || g.status === "done") continue;
    const status = String(it.status ?? "");
    if (status !== "done") {
      await patchGenerations([g.id], { status: status === "refused" ? "refused" : "failed" });
      continue;
    }
    const assetId = await saveAsset(job, g, it, job.type === "ai.clip" ? "ai_clip" : "ai_picture");
    if (!assetId) {
      await patchGenerations([g.id], { status: "failed" });
      continue;
    }
    await patchGenerations([g.id], { status: "done", asset_id: assetId, cost_usd: num(it.cost_usd), cost_inr: num(it.cost_inr), model: typeof it.model === "string" ? it.model.slice(0, 120) : g.model });
    made += 1;
    if (job.type === "ai.picture" && g.scene_id) await attach(g.project_id, g.scene_id, assetId, g.created_by);
  }
  if (made > 0 && job.type === "ai.picture") await markUsesAi(job.project_id);
}

/** Readiness line for the Build tab: AI picture scenes and how many have a painted picture attached. */
export async function aiReadiness(projectId: string): Promise<{ needed: number; ready: number; painting: number }> {
  const st = await pictureState(projectId);
  if (!st) return { needed: 0, ready: 0, painting: 0 };
  return { needed: st.scenes.length, ready: st.scenes.filter((s) => st.painted.has(s.id)).length, painting: st.scenes.filter((s) => st.running.has(s.id) && !st.painted.has(s.id)).length };
}

export function isStyleSlug(v: unknown): v is string {
  return typeof v === "string" && STYLE_SLUG_RE.test(v);
}

// ---------------------------------------------------------------- Settings → Styles (owner)

/** Saves a style's wording and On/Off. The wording passes the content check; people and animals are never checked. */
export async function saveStyle(me: Member, slug: string, input: { wording: string; enabled: boolean }): Promise<Ok | Fail> {
  if (me.role !== "owner") return no("Only the owner can change styles.");
  if (!isStyleSlug(slug)) return no("That style is not here.");
  const wording = String(input.wording ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  if (wording.length < 3) return no("Write a few words for this style.");
  const guard = await guardContent({ projectId: null, memberId: me.id, fields: [{ where: "style wording", text: wording, ai: true }], products: productTerms() });
  if (!guard.ok) return no(guard.error);
  const { data } = await studioDb().from("style_presets").update({ wording, enabled: Boolean(input.enabled), updated_at: new Date().toISOString(), updated_by: me.user_id }).eq("slug", slug).select("slug");
  if (!((data ?? []) as unknown[]).length) return no("That style is not here.");
  if (!input.enabled) {
    const on = (await listStyles()).filter((x) => x.enabled);
    if (!on.length) {
      await studioDb().from("style_presets").update({ enabled: true }).eq("slug", slug);
      return no("Keep at least one style switched on.");
    }
  }
  return { ok: true, data: undefined, message: "Style saved." };
}

/** "Reset to starting wording". */
export async function resetStyle(me: Member, slug: string): Promise<Ok<{ wording: string }> | Fail> {
  if (me.role !== "owner") return no("Only the owner can change styles.");
  if (!isStyleSlug(slug)) return no("That style is not here.");
  const { data } = await studioDb().from("style_presets").select("seed_wording").eq("slug", slug).maybeSingle();
  const seed = (data as { seed_wording: string } | null)?.seed_wording;
  if (!seed) return no("That style is not here.");
  await studioDb().from("style_presets").update({ wording: seed, updated_at: new Date().toISOString(), updated_by: me.user_id }).eq("slug", slug);
  return { ok: true, data: { wording: seed }, message: "Back to the starting wording." };
}
