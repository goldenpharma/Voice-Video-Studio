import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { rowsByPath } from "@/lib/media-lookup";
import { logTransfers } from "@/lib/transfer-log";
import { getProject } from "@/lib/projects";
import { getAlignment } from "@/lib/voiceovers";
import { effectiveSentences } from "@/lib/timings-core";
import { getPlan, listScenes, type SceneRow } from "@/lib/scenes";
import { wordsFor } from "@/lib/scenes/edit";
import { loadJob, startJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { isActive, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { failureText } from "@/lib/job-errors";
import { registerFile } from "@/lib/storage";
import { addActivity, type Actor } from "@/lib/steps";
import { creditLine, licenceOf, SOURCE_NAMES as SEARCH_SOURCE_NAMES, MIN_RESULT_WIDTH, type PhotoResult } from "@/lib/photo-search-core";
import {
  attachProblem,
  autoPickWhy,
  autoPickUnchecked,
  geminiSkippedNote,
  checkMediaFile,
  defaultTreatment,
  gateFor,
  linkProblem,
  LINK_LICENCES,
  mediaNeedFor,
  qualityLines,
  samePhoneModel,
  searchWordsFor,
  slotsFor,
  slotState,
  smallPhotoOk,
  uploadCredit,
  photoCheckCost,
  fitForScene,
  saveProblem,
  SAVED_IMAGES_LIMIT,
  TREATMENT_LABELS,
  NOT_ATTACHED_PREFIX,
  type AssetKind,
  type AssetSource,
  type CreditRow,
  type Gate,
  type Slot,
  type SlotState,
  type Treatment,
} from "@/lib/assets-core";
import type { Member } from "@/lib/members";
import { getSettings } from "@/lib/settings";
import { secretStatus } from "@/lib/secrets";
import { geminiKeyFrom, type GeminiKeyName } from "@/lib/gemini-key-core";
import { shorterPhotoWords, type PhotoFacts, type PhotoSlotFact } from "@/lib/auto/photos-core";

/** "Find photos for all" had no empty photo slot with words to search. */
export const NOTHING_TO_FIND = "Every photo scene already has a photo (or is waiting for the owner).";

/**
 * Photos & media (Phase 8). Every write goes through here, with the gate enforced on the server:
 * a rejected photo cannot be attached, and a `small_only` photo cannot be set to full screen (rule 18).
 * Real photos only (rule 2). Files expire after 24 hours (rule 6); the asset rows (credit, licence, numbers) stay.
 * Only the owner can mark an upload as showing a real, identifiable person. Nothing else about people is checked.
 */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data: T; message?: string };
type R<T = undefined> = Ok<T> | Fail;
const no = (error: string): Fail => ({ ok: false, error });

export type AssetRow = {
  id: string;
  project_id: string | null;
  kind: AssetKind;
  source: AssetSource;
  title: string;
  source_url: string | null;
  page_url: string | null;
  author: string;
  licence: string;
  licence_url: string | null;
  credit_line: string;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  fps: number | null;
  sharpness: number | null;
  gate: Gate;
  gate_message: string;
  path: string | null;
  preview_path: string | null;
  cutout_path: string | null;
  card_path: string | null;
  crop: Record<string, number> | null;
  treatment: Treatment | null;
  cutout_tolerance: number;
  real_person_owner_supplied: boolean;
  private_data_checked_by: string | null;
  private_data_checked_at: string | null;
  auto_picked: boolean;
  for_scene_id: string | null;
  for_slot: string | null;
  fetch_state: "fetching" | "ready" | "failed";
  fetch_error: string | null;
  job_id: string | null;
  proxy_key: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  saved_at: string | null;
  saved_by: string | null;
};
export const ASSET_COLUMNS =
  "id, project_id, kind, source, title, source_url, page_url, author, licence, licence_url, credit_line, width, height, duration_seconds, fps, sharpness, gate, gate_message, path, preview_path, cutout_path, card_path, crop, treatment, cutout_tolerance, real_person_owner_supplied, private_data_checked_by, private_data_checked_at, auto_picked, for_scene_id, for_slot, fetch_state, fetch_error, job_id, proxy_key, created_by, created_at, updated_at, saved_at, saved_by";

export type SceneAssetRow = { scene_id: string; slot: Slot; project_id: string; asset_id: string | null; state: "attached" | "auto_picked" | "owner_needed"; created_by: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

function num(v: unknown): number | null {
  const n = Number(v);
  return v === null || v === undefined || !Number.isFinite(n) ? null : n;
}

function normalise(a: AssetRow): AssetRow {
  return { ...a, width: num(a.width), height: num(a.height), sharpness: num(a.sharpness), duration_seconds: num(a.duration_seconds), fps: num(a.fps) };
}

// ---------------------------------------------------------------- reading

export async function getAsset(id: string): Promise<AssetRow | null> {
  if (!UUID.test(id)) return null;
  const { data, error } = await studioDb().from("assets").select(ASSET_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the photo");
  return data ? normalise(data as AssetRow) : null;
}

async function slotRows(projectId: string): Promise<SceneAssetRow[]> {
  const { data, error } = await studioDb().from("scene_assets").select("scene_id, slot, project_id, asset_id, state, created_by").eq("project_id", projectId);
  if (error) throw new Error("Could not read the photos");
  return (data ?? []) as SceneAssetRow[];
}

type FileInfo = { id: string; bytes: number | null; alive: boolean; expiresAt: string | null };

async function fileInfo(paths: string[]): Promise<Map<string, FileInfo>> {
  const out = new Map<string, FileInfo>();
  const db = studioDb();
  const data = await rowsByPath(paths, (batch) => db.from("media_files").select("id, path, bytes, expires_at, deleted_at").in("path", batch));
  const now = Date.now();
  for (const r of data as { id: string; path: string; bytes: number | string | null; expires_at: string | null; deleted_at: string | null }[]) {
    out.set(r.path, { id: r.id, bytes: r.bytes === null ? null : Number(r.bytes), alive: !r.deleted_at && !(r.expires_at && new Date(r.expires_at).getTime() <= now), expiresAt: r.expires_at });
  }
  return out;
}

/** Signs one preview link; the transfer is noted in `issued` and logged once for the whole page (one insert). */
async function sign(path: string | null, files: Map<string, FileInfo>, issued: FileInfo[]): Promise<string | null> {
  const f = path ? files.get(path) : undefined;
  if (!path || !f?.alive) return null;
  const s = await studioDb().bucket().createSignedUrl(path, 3600);
  if (s.error || !s.data) return null;
  issued.push(f);
  return s.data.signedUrl;
}

export type AssetView = {
  id: string;
  projectId: string | null;
  kind: AssetKind;
  source: AssetSource;
  sourceName: string;
  title: string;
  author: string;
  licence: string;
  licenceUrl: string | null;
  pageUrl: string | null;
  creditLine: string;
  width: number | null;
  height: number | null;
  sharpness: number | null;
  gate: Gate;
  lines: string[];
  durationSeconds: number | null;
  fps: number | null;
  treatment: Treatment | null;
  crop: Record<string, number> | null;
  cutoutTolerance: number;
  realPerson: boolean;
  privacyChecked: boolean;
  autoPicked: boolean;
  fetchState: "fetching" | "ready" | "failed";
  failure: { what: string; try: string } | null;
  /** "Use" fetched this photo but could not put it on its scene: why (shown on its card). */
  notAttached: string | null;
  job: JobView | null;
  previewUrl: string | null;
  cardUrl: string | null;
  cutoutUrl: string | null;
  fileGone: boolean;
  /** In "Saved images": its files are kept (not deleted by the 10-day cleanup) for future videos. */
  saved: boolean;
  expiresAt: string | null;
  canFetchAgain: boolean;
  createdAt: string;
};

function linesFor(a: AssetRow): string[] {
  if (a.kind === "photo" && a.width && a.sharpness !== null && a.fetch_state === "ready") return qualityLines(a.width, a.sharpness);
  return a.gate_message ? a.gate_message.split("\n").filter(Boolean) : [];
}

function parseFailure(text: string | null): { what: string; try: string } | null {
  if (!text) return null;
  const [what, tryText] = text.split("\n");
  return { what: what || "Could not fetch this photo.", try: tryText || "Try again, or upload a photo." };
}

/** Marks assets whose fetch job failed or stopped (the worker callback only reports finished work). */
async function syncFetching(assets: AssetRow[]): Promise<Map<string, JobRow>> {
  const jobs = new Map<string, JobRow>();
  const waiting = assets.filter((a) => a.fetch_state === "fetching" && a.job_id);
  for (const a of waiting) {
    const job = await loadJob(a.job_id!);
    if (!job) continue;
    jobs.set(a.id, job);
    if (job.status === "done") {
      await onAssetJobComplete(job, (job.result ?? {}) as Record<string, unknown>).catch(() => undefined);
    } else if (job.status === "failed" || job.status === "cancelled") {
      const t = job.status === "cancelled" ? { what: "Fetching was stopped.", try: "Press Fetch again, or pick another photo." } : { what: job.error_what ?? failureText(job.type, job.error_code).what, try: job.error_try ?? failureText(job.type, job.error_code).try };
      const fetch_error = `${t.what}\n${t.try}`.slice(0, 300);
      await studioDb().from("assets").update({ fetch_state: "failed", fetch_error, updated_at: new Date().toISOString() }).eq("id", a.id);
      a.fetch_state = "failed";
      a.fetch_error = fetch_error;
    }
  }
  return jobs;
}

export async function assetViews(assets: AssetRow[]): Promise<AssetView[]> {
  const jobs = await syncFetching(assets);
  const files = await fileInfo(assets.flatMap((a) => [a.path, a.preview_path, a.card_path, a.cutout_path].filter(Boolean) as string[]));
  const issued: FileInfo[] = [];
  const views = await Promise.all(
    assets.map(async (a) => {
      const main = a.path ? files.get(a.path) : undefined;
      const fileGone = a.fetch_state === "ready" && Boolean(a.path) && !main?.alive;
      const job = jobs.get(a.id);
      return {
        id: a.id,
        projectId: a.project_id,
        kind: a.kind,
        source: a.source,
        sourceName: a.source === "wikimedia" || a.source === "openverse" ? SEARCH_SOURCE_NAMES[a.source] : a.source === "upload" ? "Uploaded" : a.source === "link" ? "Pasted link" : "AI",
        title: a.title,
        author: a.author,
        licence: a.licence,
        licenceUrl: a.licence_url,
        pageUrl: a.page_url,
        creditLine: a.credit_line,
        width: a.width,
        height: a.height,
        sharpness: a.sharpness,
        gate: a.gate,
        lines: linesFor(a),
        durationSeconds: a.duration_seconds,
        fps: a.fps,
        treatment: a.treatment,
        crop: a.crop,
        cutoutTolerance: a.cutout_tolerance ?? 18,
        realPerson: a.real_person_owner_supplied,
        privacyChecked: Boolean(a.private_data_checked_at),
        autoPicked: a.auto_picked,
        fetchState: a.fetch_state,
        failure: a.fetch_state === "failed" ? parseFailure(a.fetch_error) : null,
        notAttached: a.fetch_state === "ready" && a.fetch_error?.startsWith(NOT_ATTACHED_PREFIX) ? a.fetch_error.slice(NOT_ATTACHED_PREFIX.length) : null,
        job: job && isActive(job.status) ? toView(job) : null,
        previewUrl: await sign(a.preview_path, files, issued),
        cardUrl: await sign(a.card_path, files, issued),
        cutoutUrl: await sign(a.cutout_path, files, issued),
        fileGone,
        saved: Boolean(a.saved_at),
        expiresAt: main?.expiresAt ?? null,
        canFetchAgain: (fileGone || a.fetch_state === "failed") && Boolean(a.source_url) && a.source !== "upload",
        createdAt: a.created_at,
      };
    }),
  );
  await logTransfers(issued.map((f) => ({ who: "browser" as const, mediaFileId: f.id, bytes: f.bytes })));
  return views;
}

export type SlotView = { slot: Slot; words: string; state: SlotState; asset: AssetView | null; why?: string | null };
export type PhotoSceneView = { id: string; idx: number; t0: number; t1: number; line: string; kind: string; description: string; need: "photo" | "recording"; slots: SlotView[]; tried: AssetView[] };
export type PhotosView = {
  ready: boolean;
  reason: string | null;
  scenes: PhotoSceneView[];
  total: number;
  done: number;
  credits: CreditRow[];
  autoJob: JobView | null;
  /** G3: "Find photos for all" asks Gemini about each photo first (paid): what the next run would cost. */
  photoCheck?: PhotoCheckPlan | null;
  /** A4: the last "Find photos for all" ran without Gemini: why, and that its picks need a person's check. */
  geminiSkipped?: string | null;
};

export type PhotoCheckPlan = {
  slots: number;
  typicalInr: number;
  maxInr: number;
  maxUsd: number;
  model: string;
  pricesInUsd: [number, number];
  usdInr: number;
  /** A4: the key the check uses — the separate Gemini key when saved, else the Google Cloud key. */
  keyName: GeminiKeyName;
};

/** G3: the Gemini photo check is on in Settings and a Gemini or Google key is saved (A4): its cost for this many slots. */
async function photoCheckPlan(slots: number): Promise<PhotoCheckPlan | null> {
  const settings = await getSettings();
  if (!settings.gemini_photo_check) return null;
  const keyName = geminiKeyFrom(await secretStatus().catch(() => []));
  if (!keyName) return null;
  const prices = { inUsdPerMtok: settings.gemini_price_in_usd_per_mtok, outUsdPerMtok: settings.gemini_price_out_usd_per_mtok, usdInr: settings.usd_inr_rate };
  return { slots, ...photoCheckCost(slots, prices), model: settings.gemini_model, pricesInUsd: [prices.inUsdPerMtok, prices.outUsdPerMtok], usdInr: prices.usdInr, keyName };
}

type AutoTodo = { scene_id: string; slot: Slot; words: string; small_ok: boolean };

/** The photo slots "Find photos for all" would search: empty, with photo words (at most 200). `shorter` (A4, an
 *  automatic video's second search) cuts the words down to the first few (a model number kept). */
function autoPickTodo(scenes: SceneRow[], slots: SceneAssetRow[], shorter = false): AutoTodo[] {
  const todo: AutoTodo[] = [];
  for (const s of scenes) {
    if (mediaNeedFor(s.kind, s.spec) !== "photo") continue;
    for (const slot of slotsFor(s.kind)) {
      if (slots.some((x) => x.scene_id === s.id && x.slot === slot)) continue;
      const full = searchWordsFor(s, slot).trim();
      const words = shorter ? shorterPhotoWords(full) : full;
      if (words) todo.push({ scene_id: s.id, slot, words: words.slice(0, 120), small_ok: smallPhotoOk(s.kind) });
    }
  }
  return todo.slice(0, 200);
}

/** The Photos tab: scenes that need a photo or a recording, in order, with what each slot holds. */
export async function photosView(projectId: string): Promise<PhotosView | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const plan = await getPlan(projectId);
  if (!plan) return { ready: false, reason: "Plan the scenes first (Scenes tab). Scenes that need a photo appear here.", scenes: [], total: 0, done: 0, credits: [], autoJob: null };
  const [scenes, slots, align] = await Promise.all([listScenes(plan.id), slotRows(projectId), getAlignment(projectId).catch(() => null)]);
  const sentences = align ? effectiveSentences(align.sentences, align.overrides).map((s) => ({ i: s.i, text: s.text, t0: Number(s.t0), t1: Number(s.t1) })) : [];
  const needing = scenes.filter((s) => mediaNeedFor(s.kind, s.spec));
  const ids = needing.map((s) => s.id);
  let tried: AssetRow[] = [];
  if (ids.length) {
    const { data, error } = await studioDb().from("assets").select(ASSET_COLUMNS).in("for_scene_id", ids).order("created_at", { ascending: false }).limit(400);
    if (error) throw new Error("Could not read the photos");
    tried = ((data ?? []) as AssetRow[]).map(normalise);
  }
  const attachedIds = [...new Set(slots.map((s) => s.asset_id).filter((x): x is string => Boolean(x)))];
  const missing = attachedIds.filter((id) => !tried.some((a) => a.id === id));
  if (missing.length) {
    const { data } = await studioDb().from("assets").select(ASSET_COLUMNS).in("id", missing);
    tried = tried.concat(((data ?? []) as AssetRow[]).map(normalise));
  }
  const views = new Map((await assetViews(tried)).map((v) => [v.id, v]));
  const { whyNot, unchecked, geminiSkipped } = await autoPickReasons(projectId);
  const out: PhotoSceneView[] = needing.map((s) => {
    const need = mediaNeedFor(s.kind, s.spec)!;
    const forScene = tried.filter((a) => a.for_scene_id === s.id);
    return {
      id: s.id,
      idx: s.idx,
      t0: s.t0,
      t1: s.t1,
      line: wordsFor(sentences, s.sentence_from, s.sentence_to) || s.description,
      kind: s.kind,
      description: s.description,
      need,
      slots: slotsFor(s.kind).map((slot) => {
        const row = slots.find((r) => r.scene_id === s.id && r.slot === slot) ?? null;
        const latest = forScene.find((a) => (a.for_slot ?? "main") === slot && a.fetch_state === "ready");
        const state = slotState(row, latest?.gate ?? null);
        return {
          slot,
          words: searchWordsFor(s, slot),
          state,
          asset: row?.asset_id ? (views.get(row.asset_id) ?? null) : null,
          why:
            state === "to_find"
              ? (whyNot.get(`${s.id}:${slot}`) ?? null)
              : state === "auto_picked" && row?.asset_id && unchecked.get(`${s.id}:${slot}`)?.assetPath === (tried.find((a) => a.id === row.asset_id)?.path ?? null)
                ? (unchecked.get(`${s.id}:${slot}`)?.text ?? null)
                : null,
        };
      }),
      tried: forScene.slice(0, 8).map((a) => views.get(a.id)!).filter(Boolean),
    };
  });
  const done = out.filter((s) => s.slots.every((x) => x.state === "picked" || x.state === "auto_picked")).length;
  const autoJob = await latestAutoJob(projectId);
  const left = autoPickTodo(scenes, slots).length;
  const photoCheck = left ? await photoCheckPlan(left) : null;
  return { ready: true, reason: null, scenes: out, total: out.length, done, credits: await projectCredits(projectId, scenes, slots), autoJob, photoCheck, geminiSkipped };
}

/**
 * The last finished "Find photos for all": why it left each slot empty, and (A4) which picks Gemini did not look at
 * (keyed "sceneId:slot", with the picked file so an older note never sticks to a newer photo), and the plain
 * "Gemini was skipped: …" line when Gemini could not run.
 */
async function autoPickReasons(projectId: string): Promise<{ whyNot: Map<string, string>; unchecked: Map<string, { text: string; assetPath: string | null }>; geminiSkipped: string | null }> {
  const whyNot = new Map<string, string>();
  const unchecked = new Map<string, { text: string; assetPath: string | null }>();
  const { data } = await studioDb().from("jobs").select("result").eq("project_id", projectId).eq("type", "asset.auto_pick").eq("status", "done").order("created_at", { ascending: false }).limit(1);
  const result = (((data ?? []) as { result: unknown }[])[0]?.result ?? null) as { picks?: unknown } | null;
  const picks = Array.isArray(result?.picks) ? (result!.picks as Record<string, unknown>[]) : [];
  for (const p of picks) {
    if (!p || typeof p.scene_id !== "string") continue;
    const key = `${p.scene_id}:${String(p.slot ?? "main")}`;
    if (p.found === true) {
      const text = autoPickUnchecked(p.unchecked);
      if (text) unchecked.set(key, { text, assetPath: typeof p.original_path === "string" ? p.original_path : null });
      continue;
    }
    const why = autoPickWhy(p.reasons);
    if (why) whyNot.set(key, why);
  }
  return { whyNot, unchecked, geminiSkipped: geminiSkippedNote(result) };
}

async function latestAutoJob(projectId: string): Promise<JobView | null> {
  const { data } = await studioDb().from("jobs").select("id").eq("project_id", projectId).eq("type", "asset.auto_pick").order("created_at", { ascending: false }).limit(1);
  const id = ((data ?? []) as { id: string }[])[0]?.id;
  if (!id) return null;
  const job = await loadJob(id);
  return job && (isActive(job.status) || job.status === "failed") ? toView(job) : null;
}

/** Credits: attached assets of the current plan, once each, in order of first use (kept after files are deleted). */
export async function projectCredits(projectId: string, scenesIn?: SceneRow[], slotsIn?: SceneAssetRow[]): Promise<CreditRow[]> {
  let scenes = scenesIn;
  if (!scenes) {
    const plan = await getPlan(projectId);
    scenes = plan ? await listScenes(plan.id) : [];
  }
  const slots = slotsIn ?? (await slotRows(projectId));
  const idxOf = new Map(scenes.map((s) => [s.id, s.idx]));
  const first = new Map<string, number>();
  for (const r of slots) {
    const idx = idxOf.get(r.scene_id);
    if (!r.asset_id || idx === undefined) continue;
    first.set(r.asset_id, Math.min(first.get(r.asset_id) ?? Infinity, idx));
  }
  const music = await musicCreditRow(projectId);
  if (!first.size) return music ? [music] : [];
  const { data, error } = await studioDb().from("assets").select("id, title, credit_line, licence, page_url, kind").in("id", [...first.keys()]);
  if (error) throw new Error("Could not read the credits");
  // AI pictures and clips are made for this video (no one to credit); the upload declares the video as AI (rule 3).
  const rows = ((data ?? []) as { id: string; title: string; credit_line: string; licence: string; page_url: string | null; kind?: string }[])
    .filter((a) => a.kind !== "ai_picture" && a.kind !== "ai_clip")
    .map((a) => ({ assetId: a.id, firstScene: first.get(a.id)!, title: a.title, creditLine: a.credit_line ?? "", licence: a.licence ?? "", pageUrl: a.page_url }))
    .sort((x, y) => x.firstScene - y.firstScene || x.title.localeCompare(y.title));
  return music ? [...rows, music] : rows;
}

/** Phase 9: the background music track's credit joins the project credits (only while music is on). */
async function musicCreditRow(projectId: string): Promise<CreditRow | null> {
  const { data: p } = await studioDb().from("projects").select("music_enabled, music_track_id").eq("id", projectId).maybeSingle();
  const proj = p as { music_enabled?: boolean; music_track_id?: string | null } | null;
  if (!proj?.music_enabled || !proj.music_track_id) return null;
  const { data: t } = await studioDb().from("music_tracks").select("id, asset_id, title, credit_line, licence_note, state").eq("id", proj.music_track_id).maybeSingle();
  const track = t as { id: string; asset_id: string | null; title: string; credit_line: string; licence_note: string; state: string } | null;
  if (!track || track.state === "failed") return null;
  return { assetId: track.asset_id ?? track.id, firstScene: 0, title: `Music: ${track.title || "Background music"}`, creditLine: track.credit_line ?? "", licence: track.licence_note ?? "", pageUrl: null };
}

// ---------------------------------------------------------------- starting a fetch

async function sceneOf(projectId: string, sceneId: string): Promise<SceneRow | null> {
  const plan = await getPlan(projectId);
  if (!plan) return null;
  const scenes = await listScenes(plan.id);
  return scenes.find((s) => s.id === sceneId) ?? null;
}

async function openProject(projectId: string): Promise<Fail | null> {
  const p = await getProject(projectId);
  if (!p) return no("That video is not here.");
  if (p.archived_at) return no("This video is archived. Restore it first.");
  return null;
}

type Target = { projectId: string; sceneId: string | null; slot: Slot };

async function checkTarget(t: Target): Promise<Fail | { scene: SceneRow | null }> {
  const bad = await openProject(t.projectId);
  if (bad) return bad;
  if (!t.sceneId) return { scene: null };
  const scene = await sceneOf(t.projectId, t.sceneId);
  if (!scene || !mediaNeedFor(scene.kind, scene.spec)) return no("That scene is not here. Reload the page.");
  if (!slotsFor(scene.kind).includes(t.slot)) return no("That scene is not here. Reload the page.");
  return { scene };
}

async function insertAsset(row: Partial<AssetRow>): Promise<AssetRow> {
  const { data, error } = await studioDb().from("assets").insert(row).select(ASSET_COLUMNS).single();
  if (error || !data) throw new Error("Could not save the photo");
  return normalise(data as AssetRow);
}

/** attach: the photo goes on the scene it was picked for once it passes the check ("Use" and "Paste a link"). */
async function startIngest(me: Member, asset: AssetRow, files?: Record<string, string>, ext?: string, attach = false): Promise<R<{ assetId: string; jobId: string }>> {
  const r = await startJob({
    type: "asset.ingest",
    projectId: asset.project_id,
    title: asset.kind === "recording" ? "Checking a recording" : "Fetching and checking a photo",
    input: { asset_id: asset.id, kind: asset.kind, ...(asset.source_url && !files ? { source_url: asset.source_url } : {}), ...(ext ? { ext } : {}), ...(attach && asset.for_scene_id ? { attach: true } : {}) },
    files,
    actor: actorOf(me),
  });
  if (!r.ok) {
    await studioDb().from("assets").update({ fetch_state: "failed", fetch_error: `${r.message}\nTry again in a minute.`.slice(0, 300) }).eq("id", asset.id);
    return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  }
  await studioDb().from("assets").update({ job_id: r.jobId, fetch_state: "fetching", fetch_error: null, updated_at: new Date().toISOString() }).eq("id", asset.id);
  return { ok: true, data: { assetId: asset.id, jobId: r.jobId } };
}

const ALLOWED_FILE_HOSTS: Record<"wikimedia" | "openverse", RegExp | null> = { wikimedia: /^upload\.wikimedia\.org$/i, openverse: null };

/** "Use" on a search result: saves the result's record (licence and credit re-checked here) and fetches the photo. */
export async function fetchSearchResult(me: Member, t: Target, result: PhotoResult): Promise<R<{ assetId: string; jobId: string }>> {
  const target = await checkTarget(t);
  if ("ok" in target) return target;
  if (target.scene && mediaNeedFor(target.scene.kind, target.scene.spec) !== "photo") return no("This scene needs a screen recording, not a photo.");
  if (result.source !== "wikimedia" && result.source !== "openverse") return no("Pick a photo from the results.");
  if (linkProblem(result.fileUrl) || (result.pageUrl && linkProblem(result.pageUrl))) return no("Pick a photo from the results.");
  const host = new URL(result.fileUrl).hostname;
  const hostRule = ALLOWED_FILE_HOSTS[result.source];
  if (hostRule && !hostRule.test(host)) return no("Pick a photo from the results.");
  const lic = licenceOf(result.licence);
  if (!lic) return no("This photo's licence does not allow use in a monetised video.");
  if (result.width !== null && result.width < MIN_RESULT_WIDTH) return no("This photo is too small (under 1,200 px wide). Pick a bigger one.");
  const title = String(result.title ?? "").slice(0, 300) || "Photo";
  const author = String(result.author ?? "").slice(0, 300);
  const asset = await insertAsset({
    project_id: t.projectId,
    kind: "photo",
    source: result.source,
    title,
    source_url: result.fileUrl.slice(0, 2000),
    page_url: result.pageUrl ? result.pageUrl.slice(0, 2000) : null,
    author,
    licence: lic.label,
    licence_url: result.licenceUrl ? String(result.licenceUrl).slice(0, 500) : null,
    credit_line: creditLine(title, author, lic.label, result.pageUrl, SEARCH_SOURCE_NAMES[result.source]),
    for_scene_id: t.sceneId,
    for_slot: t.sceneId ? t.slot : null,
    fetch_state: "fetching",
    created_by: me.id,
  });
  return startIngest(me, asset, undefined, undefined, true);
}

export type LinkInput = { url: string; creditLine: string; licence: string; pageUrl: string };

/** "Paste a link": an http(s) image address with a required credit line and licence. */
export async function fetchLink(me: Member, t: Target, input: LinkInput): Promise<R<{ assetId: string; jobId: string }>> {
  const target = await checkTarget(t);
  if ("ok" in target) return target;
  if (target.scene && mediaNeedFor(target.scene.kind, target.scene.spec) !== "photo") return no("Links are for photos. Upload the recording instead.");
  const url = String(input.url ?? "").trim();
  const bad = linkProblem(url);
  if (bad) return no(bad);
  const credit = String(input.creditLine ?? "").trim();
  if (!credit) return no("Add a credit line (who made the photo and where it is from).");
  if (!(LINK_LICENCES as readonly string[]).includes(input.licence)) return no("Choose the photo's licence.");
  const page = String(input.pageUrl ?? "").trim();
  if (page && linkProblem(page)) return no("The source page address does not look right.");
  const fileName = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " ").trim();
  const asset = await insertAsset({
    project_id: t.projectId,
    kind: "photo",
    source: "link",
    title: (fileName || "Photo from a link").slice(0, 300),
    source_url: url,
    page_url: page || null,
    licence: input.licence,
    credit_line: credit.slice(0, 500),
    for_scene_id: t.sceneId,
    for_slot: t.sceneId ? t.slot : null,
    fetch_state: "fetching",
    created_by: me.id,
  });
  return startIngest(me, asset, undefined, undefined, true);
}

export type UploadInput = { path: string; bytes: number; fileName: string; realPerson: boolean; creditLine?: string };

/** An uploaded photo or recording (already in storage). The real-person tick is owner-only, checked here. */
export async function addUpload(me: Member, t: Target | { projectId: null; sceneId: null; slot: Slot }, input: UploadInput): Promise<R<{ assetId: string; jobId: string }>> {
  if (input.realPerson && me.role !== "owner") return no("Photos of real people are added by the owner.");
  const check = checkMediaFile(input.fileName, input.bytes);
  if (!check.ok) return no(check.error);
  let scene: SceneRow | null = null;
  if (t.projectId) {
    const target = await checkTarget(t as Target);
    if ("ok" in target) return target;
    scene = target.scene;
    const want = scene ? mediaNeedFor(scene.kind, scene.spec) : null;
    if (want && want !== check.kind) return no(want === "photo" ? "This scene needs a photo, not a recording." : "This scene needs a screen recording, not a photo.");
  }
  const folder = t.projectId ? `projects/${t.projectId}/asset_upload/` : "tools/media/";
  const shape = new RegExp(`^${folder.replace(/\//g, "\\/")}[0-9a-f-]{36}\\.${check.ext}$`);
  if (!shape.test(input.path)) return no("Upload the file again.");
  await registerFile({ path: input.path, kind: "asset_upload", retention: "working", projectId: t.projectId, bytes: input.bytes, contentType: check.contentType, userId: me.id });
  const name = input.fileName.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " ").trim().slice(0, 300);
  const asset = await insertAsset({
    project_id: t.projectId,
    kind: check.kind,
    source: "upload",
    title: name || (check.kind === "recording" ? "Screen recording" : "Uploaded photo"),
    credit_line: (input.creditLine?.trim() || uploadCredit(me.role === "owner", me.display_name || me.email)).slice(0, 500),
    licence: "I have permission",
    real_person_owner_supplied: Boolean(input.realPerson && me.role === "owner"),
    for_scene_id: t.sceneId,
    for_slot: t.sceneId ? t.slot : null,
    fetch_state: "fetching",
    created_by: me.id,
  });
  return startIngest(me, asset, { original: input.path }, check.ext);
}

/** "Fetch again" for a sourced photo whose file was deleted by the 10-day cleanup (uploads must be uploaded again). */
export async function fetchAgain(me: Member, assetId: string): Promise<R<{ assetId: string; jobId: string }>> {
  const a = await getAsset(assetId);
  if (!a) return no("That photo is not here.");
  if (a.project_id) {
    const bad = await openProject(a.project_id);
    if (bad) return bad;
  }
  if (a.source === "upload" || !a.source_url) return no("Uploads cannot be fetched again. Upload the file again.");
  if (a.fetch_state === "fetching") return no("This photo is already being fetched.");
  return startIngest(me, a);
}

// ---------------------------------------------------------------- job results

async function deleteRawUpload(path: string): Promise<void> {
  try {
    await studioDb().bucket().remove([path]);
    await studioDb().from("media_files").update({ deleted_at: new Date().toISOString() }).eq("path", path);
  } catch {
    // The hourly cleaner removes it at 24 hours anyway.
  }
}

async function applyIngest(job: JobRow, r: Record<string, unknown>): Promise<void> {
  const id = String(r.asset_id ?? (job.input as Record<string, unknown>)?.asset_id ?? "");
  const a = await getAsset(id);
  if (!a || a.job_id !== job.id) return;
  // Already saved for this job (the worker's callback and the page both report it): never apply twice.
  if (a.fetch_state === "ready") return;
  const width = num(r.width);
  const sharpness = num(r.sharpness);
  const kind = a.kind;
  const gateRaw = String(r.gate ?? "not_checked");
  const gate: Gate = ["pass", "small_only", "reject"].includes(gateRaw) ? (gateRaw as Gate) : "not_checked";
  const patch: Partial<AssetRow> = {
    width: width ? Math.round(width) : null,
    height: num(r.height) ? Math.round(num(r.height)!) : null,
    sharpness: kind === "photo" ? sharpness : null,
    gate,
    gate_message: kind === "photo" && width && sharpness !== null ? qualityLines(width, sharpness).join("\n") : String(r.gate_message ?? "").slice(0, 400),
    duration_seconds: num(r.duration),
    fps: num(r.fps),
    proxy_key: typeof r.proxy_key === "string" ? r.proxy_key.slice(0, 80) : null,
    path: typeof r.original_path === "string" ? r.original_path : null,
    preview_path: typeof r.preview_path === "string" ? r.preview_path : null,
    card_path: null,
    cutout_path: null,
    fetch_state: "ready",
    fetch_error: null,
    updated_at: new Date().toISOString(),
  };
  await studioDb().from("assets").update(patch).eq("id", a.id);
  const input = (job.input ?? {}) as Record<string, unknown>;
  const raw = input._files as Record<string, string> | undefined;
  if (raw?.original && raw.original !== patch.path) await deleteRawUpload(raw.original);
  if (input.attach === true) await attachAfterUse(job, { ...a, ...patch } as AssetRow);
}

/**
 * "Use" picked this photo for a scene: once fetched and checked it goes straight on that scene (state "attached",
 * shown the scene's usual way). When it cannot, the reason is saved on the photo and shown on its card.
 * Never replaces a photo already on the scene. The credit and licence saved with the photo stay as they are.
 */
async function attachAfterUse(job: JobRow, a: AssetRow): Promise<void> {
  const note = async (why: string) => {
    await studioDb().from("assets").update({ fetch_error: `${NOT_ATTACHED_PREFIX}${why}`.slice(0, 300) }).eq("id", a.id);
  };
  if (!a.project_id || !a.for_scene_id || !a.for_slot || a.kind !== "photo") return;
  const closed = await openProject(a.project_id);
  if (closed) return note(closed.error);
  const scene = await sceneOf(a.project_id, a.for_scene_id);
  const slot = a.for_slot as Slot;
  if (!scene || mediaNeedFor(scene.kind, scene.spec) !== "photo" || !slotsFor(scene.kind).includes(slot)) return note("That scene is no longer in the plan.");
  const { data } = await studioDb().from("scene_assets").select("asset_id, state").eq("scene_id", scene.id).eq("slot", slot).maybeSingle();
  const row = data as { asset_id: string | null; state: string } | null;
  if (row?.asset_id === a.id) return;
  if (row?.asset_id) return note(`Scene ${scene.idx} already has a photo. Remove it first, then press "Attach to scene" here.`);
  const verdict = fitForScene(a, scene.kind);
  if ("why" in verdict) return note(verdict.why);
  if (!String(a.credit_line ?? "").trim()) return note('Add a credit line, then press "Attach to scene".');
  const now = new Date().toISOString();
  await studioDb().from("assets").update({ treatment: verdict.treatment, auto_picked: false, fetch_error: null, updated_at: now }).eq("id", a.id);
  const { error } = await studioDb()
    .from("scene_assets")
    .upsert({ scene_id: scene.id, slot, project_id: a.project_id, asset_id: a.id, state: "attached", created_by: job.created_by ?? a.created_by ?? null, updated_at: now }, { onConflict: "scene_id,slot" });
  if (error) return note('Could not save it on the scene. Press "Attach to scene".');
  await refreshScene(a.project_id, scene);
  await addActivity(a.project_id, job.created_by ?? a.created_by ?? null, `"${a.title}" was put on scene ${scene.idx}.`).catch(() => undefined);
}

export type PickOutcome = { state: "fetching" | "attached" | "not_attached" | "failed"; sceneIdx: number | null; message: string };

/** What happened to a photo picked with "Use" (the page asks once its fetch job finishes). */
export async function pickOutcome(projectId: string, assetId: string): Promise<R<PickOutcome>> {
  const a = await getAsset(assetId);
  if (!a || a.project_id !== projectId) return no("That photo is not here.");
  const scene = a.project_id && a.for_scene_id ? await sceneOf(a.project_id, a.for_scene_id) : null;
  const idx = scene?.idx ?? null;
  if (a.fetch_state === "fetching") return { ok: true, data: { state: "fetching", sceneIdx: idx, message: "Still checking the photo." } };
  if (a.fetch_state === "failed") {
    const f = parseFailure(a.fetch_error);
    return { ok: true, data: { state: "failed", sceneIdx: idx, message: f ? `${f.what} ${f.try}` : "Could not fetch this photo." } };
  }
  if (a.for_scene_id && a.for_slot) {
    const { data } = await studioDb().from("scene_assets").select("asset_id").eq("scene_id", a.for_scene_id).eq("slot", a.for_slot).maybeSingle();
    if ((data as { asset_id: string | null } | null)?.asset_id === a.id) {
      const how = a.treatment ? ` as a ${TREATMENT_LABELS[a.treatment as Treatment].toLowerCase()}` : "";
      return { ok: true, data: { state: "attached", sceneIdx: idx, message: `Put on scene ${idx ?? ""}${how}.`.replace(" .", ".") } };
    }
  }
  const why = a.fetch_error?.startsWith(NOT_ATTACHED_PREFIX) ? a.fetch_error : `${NOT_ATTACHED_PREFIX}press "Attach to scene" on it below.`;
  return { ok: true, data: { state: "not_attached", sceneIdx: idx, message: why } };
}

async function applyTreat(job: JobRow, r: Record<string, unknown>): Promise<void> {
  const a = await getAsset(String(r.asset_id ?? ""));
  if (!a || typeof r.path !== "string") return;
  const patch: Partial<AssetRow> = { updated_at: new Date().toISOString() };
  if (r.treatment === "photo_card") patch.card_path = r.path;
  else if (r.treatment === "cutout") {
    patch.cutout_path = r.path;
    if (num(r.tolerance)) patch.cutout_tolerance = Math.round(num(r.tolerance)!);
  } else return;
  await studioDb().from("assets").update(patch).eq("id", a.id);
  if (a.saved_at) await keepFiles([r.path]);
  void job;
}

type AutoPick = {
  scene_id?: unknown;
  slot?: unknown;
  found?: unknown;
  result?: Record<string, unknown>;
  width?: unknown;
  height?: unknown;
  sharpness?: unknown;
  original_path?: unknown;
  preview_path?: unknown;
};

/** "Find photos for all" finished: each passing pick becomes an asset marked "Picked — please check", but only
 *  where the slot is still empty (a photo attached meanwhile is never replaced). Re-running this is harmless. */
async function applyAutoPick(job: JobRow, r: Record<string, unknown>): Promise<void> {
  if (!job.project_id) return;
  const picks = (Array.isArray(r.picks) ? r.picks : []) as AutoPick[];
  if (!picks.length) return;
  const plan = await getPlan(job.project_id);
  if (!plan) return;
  const scenes = await listScenes(plan.id);
  const slots = await slotRows(job.project_id);
  const touched = new Map<string, SceneRow>();
  for (const p of picks) {
    if (p.found !== true || !p.result) continue;
    const scene = scenes.find((s) => s.id === p.scene_id);
    const slot = String(p.slot ?? "main") as Slot;
    if (!scene || mediaNeedFor(scene.kind, scene.spec) !== "photo" || !slotsFor(scene.kind).includes(slot)) continue;
    if (slots.some((x) => x.scene_id === scene.id && x.slot === slot)) continue;
    const res = p.result;
    const source = res.source === "wikimedia" || res.source === "openverse" ? res.source : null;
    const lic = licenceOf(String(res.licence ?? ""));
    const width = num(p.width);
    const sharp = num(p.sharpness);
    const path = typeof p.original_path === "string" ? p.original_path : null;
    const gate = width && sharp !== null ? gateFor(width, sharp) : "reject";
    if (!source || !lic || !path || !width || sharp === null || !(gate === "pass" || (gate === "small_only" && smallPhotoOk(scene.kind)))) continue;
    const height = num(p.height) ? Math.round(num(p.height)!) : null;
    const fileUrl = String(res.file_url ?? "");
    const pageUrl = String(res.page_url ?? "");
    if (linkProblem(fileUrl) || (pageUrl && linkProblem(pageUrl))) continue;
    const title = String(res.title ?? "").slice(0, 300) || "Photo";
    const author = String(res.author ?? "").slice(0, 300);
    const asset = await insertAsset({
      project_id: job.project_id,
      kind: "photo",
      source,
      title,
      source_url: fileUrl.slice(0, 2000),
      page_url: pageUrl ? pageUrl.slice(0, 2000) : null,
      author,
      licence: lic.label,
      licence_url: typeof res.licence_url === "string" ? res.licence_url.slice(0, 500) : null,
      credit_line: creditLine(title, author, lic.label, pageUrl, SEARCH_SOURCE_NAMES[source]),
      width: Math.round(width),
      height,
      sharpness: sharp,
      gate,
      gate_message: qualityLines(width, sharp).join("\n"),
      path,
      preview_path: typeof p.preview_path === "string" ? p.preview_path : null,
      treatment: gate === "pass" ? "full" : (defaultTreatment({ kind: "photo", gate, width, height }, scene.kind) ?? "photo_card"),
      auto_picked: true,
      for_scene_id: scene.id,
      for_slot: slot,
      fetch_state: "ready",
      job_id: job.id,
      created_by: job.created_by ?? null,
    });
    const now = new Date().toISOString();
    const row = { scene_id: scene.id, slot, project_id: job.project_id, asset_id: asset.id, state: "auto_picked" as const, created_by: job.created_by ?? null, updated_at: now };
    const { error } = await studioDb().from("scene_assets").upsert(row, { onConflict: "scene_id,slot" });
    if (error) continue;
    slots.push(row);
    touched.set(scene.id, scene);
  }
  await reuseSamePhone(job, picks, scenes, slots, touched);
  for (const scene of touched.values()) await refreshScene(job.project_id, scene);
}

/**
 * A phone scene the search found nothing for gets a photo already on another scene of the same phone model
 * ("LG Prada KE850 phone screen" reuses the "LG KE850 Prada phone" photo), marked "Picked — please check".
 * Only photos from the free photo sites are reused (never an upload), and only when the scene can show it.
 */
async function reuseSamePhone(job: JobRow, picks: AutoPick[], scenes: SceneRow[], slots: SceneAssetRow[], touched: Map<string, SceneRow>): Promise<void> {
  if (!job.project_id) return;
  const wordsOf = (sceneId: string, slot: Slot) => {
    const sc = scenes.find((s) => s.id === sceneId);
    return sc ? searchWordsFor(sc, slot) : "";
  };
  const donors = slots.filter((x) => x.asset_id).map((x) => ({ words: wordsOf(x.scene_id, x.slot), assetId: x.asset_id! }));
  if (!donors.length) return;
  const cache = new Map<string, AssetRow | null>();
  for (const p of picks) {
    if (p.found === true) continue;
    const scene = scenes.find((s) => s.id === p.scene_id);
    const slot = String(p.slot ?? "main") as Slot;
    if (!scene || mediaNeedFor(scene.kind, scene.spec) !== "photo" || !slotsFor(scene.kind).includes(slot)) continue;
    if (slots.some((x) => x.scene_id === scene.id && x.slot === slot)) continue;
    const words = searchWordsFor(scene, slot);
    for (const id of donors.filter((d) => samePhoneModel(words, d.words)).map((d) => d.assetId)) {
      if (!cache.has(id)) cache.set(id, await getAsset(id));
      const a = cache.get(id);
      if (!a || a.project_id !== job.project_id || (a.source !== "wikimedia" && a.source !== "openverse") || a.real_person_owner_supplied) continue;
      if (a.kind !== "photo" || a.fetch_state !== "ready" || !(a.gate === "pass" || (a.gate === "small_only" && smallPhotoOk(scene.kind)))) continue;
      if (!(await fileAlive(a.path))) continue;
      const row = { scene_id: scene.id, slot, project_id: job.project_id, asset_id: a.id, state: "auto_picked" as const, created_by: job.created_by ?? null, updated_at: new Date().toISOString() };
      const { error } = await studioDb().from("scene_assets").upsert(row, { onConflict: "scene_id,slot" });
      if (error) break;
      slots.push(row);
      touched.set(scene.id, scene);
      break;
    }
  }
}

export async function onAssetJobComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  if (job.type === "asset.ingest") return applyIngest(job, result);
  if (job.type === "asset.treat") return applyTreat(job, result);
  if (job.type === "asset.auto_pick") return applyAutoPick(job, result);
}

/** "Find photos for all": one free job that searches for every photo slot still empty and pre-picks the first
 *  result passing licence, width and sharpness >= 90 (up to 5 checked each). Full-screen scenes need 2,400 px;
 *  scenes that show the photo smaller take 1,000 px and up (rule 18). */
export async function startAutoPick(me: Member, projectId: string, opts: { shorter?: boolean } = {}): Promise<R<{ jobId: string; count: number }>> {
  const bad = await openProject(projectId);
  if (bad) return bad;
  const plan = await getPlan(projectId);
  if (!plan) return no("Plan the scenes first (Scenes tab).");
  const running = await latestAutoJob(projectId);
  if (running && isActive(running.status)) return no("Already finding photos. Wait for it to finish.");
  const [scenes, slots] = await Promise.all([listScenes(plan.id), slotRows(projectId)]);
  const todo = autoPickTodo(scenes, slots, opts.shorter === true);
  if (!todo.length) return no(NOTHING_TO_FIND);
  // G3: with the Gemini photo check on, the most it can cost is set aside first (rule 4) and settled afterwards.
  const check = await photoCheckPlan(todo.length);
  const r = await startJob({
    type: "asset.auto_pick",
    projectId,
    title: "Finding photos for all scenes",
    input: {
      scenes: todo,
      ...(check
        ? {
            photo_check: {
              model: check.model,
              price_in_usd_per_mtok: check.pricesInUsd[0],
              price_out_usd_per_mtok: check.pricesInUsd[1],
              usd_inr_rate: check.usdInr,
              budget_inr: check.maxInr,
              key: check.keyName === "gemini_api_key" ? "gemini" : "google",
            },
          }
        : {}),
    },
    ...(check ? { keys: [check.keyName], spend: { meter: "paid" as const, provider: "gemini", action: "gemini.photo_check", amountInr: check.maxInr, amountUsd: check.maxUsd } } : {}),
    actor: actorOf(me),
  });
  if (!r.ok) {
    if (r.reason === "cap_reached") return no(`${r.message} To find photos for free, turn off the Gemini photo check in Settings → Budget.`);
    return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  }
  const checked = check ? " Gemini checks each photo first." : "";
  return { ok: true, data: { jobId: r.jobId, count: todo.length }, message: `Finding photos for ${todo.length} scene slots.${checked}` };
}

/**
 * Auto video A4: every photo slot of the current plan (scenes that need a photo), with the photo on it (its source,
 * licence and credit line), and whether the last "Find photos for all" had to skip Gemini.
 */
export async function autoPhotoFacts(projectId: string): Promise<PhotoFacts> {
  const plan = await getPlan(projectId);
  if (!plan) return { slots: [], geminiSkipped: null };
  const [scenes, slots] = await Promise.all([listScenes(plan.id), slotRows(projectId)]);
  const out: PhotoSlotFact[] = [];
  const ids = [...new Set(slots.map((x) => x.asset_id).filter((x): x is string => Boolean(x)))];
  const assets = new Map<string, AssetRow>();
  if (ids.length) {
    const { data, error } = await studioDb().from("assets").select(ASSET_COLUMNS).in("id", ids);
    if (error) throw new Error("Could not read the photos");
    for (const a of (data ?? []) as AssetRow[]) assets.set(a.id, a);
  }
  for (const s of scenes) {
    if (mediaNeedFor(s.kind, s.spec) !== "photo") continue;
    for (const slot of slotsFor(s.kind)) {
      const row = slots.find((x) => x.scene_id === s.id && x.slot === slot);
      const a = row?.asset_id ? assets.get(row.asset_id) : undefined;
      out.push({
        sceneId: s.id,
        idx: s.idx,
        t0: Number(s.t0),
        slot,
        asset: a ? { source: a.source, title: a.title, licence: a.licence ?? "", creditLine: a.credit_line ?? "" } : null,
      });
    }
  }
  const { geminiSkipped } = await autoPickReasons(projectId);
  return { slots: out, geminiSkipped };
}

/** The tab calls this when a job it shows finishes (the worker callback normally did it already). */
export async function syncAssetJob(jobId: string): Promise<void> {
  const job = await loadJob(jobId);
  if (!job || job.status !== "done" || !job.type.startsWith("asset.")) return;
  await onAssetJobComplete(job, (job.result ?? {}) as Record<string, unknown>);
}

// ---------------------------------------------------------------- treatments

export type TreatInput = { treatment: Treatment; crop: Record<string, number> | null; tolerance: number };

function cleanCrop(c: unknown): Record<string, number> | null {
  if (!c || typeof c !== "object") return null;
  const o = c as Record<string, unknown>;
  const v = ["x", "y", "w", "h"].map((k) => Number(o[k]));
  if (v.some((x) => !Number.isFinite(x))) return null;
  let [x, y, w, h] = v as [number, number, number, number];
  x = Math.min(Math.max(x, 0), 0.95);
  y = Math.min(Math.max(y, 0), 0.95);
  w = Math.min(Math.max(w, 0.05), 1 - x);
  h = Math.min(Math.max(h, 0.05), 1 - y);
  if (w >= 0.999 && h >= 0.999) return null;
  const r = (n: number) => Math.round(n * 10000) / 10000;
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}

async function fileAlive(path: string | null): Promise<boolean> {
  if (!path) return false;
  return Boolean((await fileInfo([path])).get(path)?.alive);
}

/** Saves the chosen treatment and crop; makes the card or cut-out on the worker when needed (free). */
export async function treatAsset(me: Member, assetId: string, input: TreatInput): Promise<R<{ jobId: string | null }>> {
  const a = await getAsset(assetId);
  if (!a) return no("That photo is not here.");
  if (a.project_id) {
    const bad = await openProject(a.project_id);
    if (bad) return bad;
  }
  if (a.kind !== "photo") return no("Only photos have treatments.");
  if (a.fetch_state !== "ready") return no("This photo is still being checked.");
  if (a.gate === "reject") return no("This photo is too blurry. Pick another photo.");
  const t = input.treatment;
  if (!["full", "photo_card", "cutout", "portrait_pan"].includes(t)) return no("Pick how the photo is shown.");
  if (t === "full" && a.gate !== "pass") return no("This photo is too narrow for full screen (needs about 2,400 px). Use it as a photo card.");
  if (t === "portrait_pan" && !((a.height ?? 0) > (a.width ?? 0))) return no("Portrait pan is for photos taller than wide.");
  const crop = cleanCrop(input.crop);
  const tolerance = Math.min(60, Math.max(2, Math.round(Number(input.tolerance) || 18)));
  const cropChanged = JSON.stringify(crop) !== JSON.stringify(a.crop ?? null);
  const patch: Partial<AssetRow> = { treatment: t, crop, cutout_tolerance: tolerance, updated_at: new Date().toISOString() };
  if (cropChanged) {
    patch.card_path = null;
    patch.cutout_path = null;
  }
  await studioDb().from("assets").update(patch).eq("id", a.id);
  const needsJob = (t === "photo_card" && (cropChanged || !(await fileAlive(a.card_path)))) || (t === "cutout" && (cropChanged || tolerance !== a.cutout_tolerance || !(await fileAlive(a.cutout_path))));
  if (!needsJob) return { ok: true, data: { jobId: null } };
  if (!(await fileAlive(a.path))) return no(a.source === "upload" ? "This photo was deleted by the 10-day cleanup. Upload it again." : "This photo was deleted by the 10-day cleanup. Press 'Fetch again' to get it back.");
  const r = await startJob({
    type: "asset.treat",
    projectId: a.project_id,
    title: t === "cutout" ? "Removing the background" : "Making the photo card",
    input: { asset_id: a.id, treatment: t, tolerance, crop },
    files: { original: a.path! },
    actor: actorOf(me),
  });
  if (!r.ok) return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  return { ok: true, data: { jobId: r.jobId } };
}

// ---------------------------------------------------------------- attach / remove

async function refreshScene(projectId: string, scene: SceneRow): Promise<void> {
  const { data } = await studioDb().from("scene_assets").select("scene_id, slot, asset_id, state").eq("scene_id", scene.id);
  const rows = (data ?? []) as SceneAssetRow[];
  const slots = slotsFor(scene.kind);
  const ids = slots.map((s) => rows.find((r) => r.slot === s)?.asset_id).filter((x): x is string => Boolean(x));
  const need = mediaNeedFor(scene.kind, scene.spec);
  const full = slots.every((s) => rows.some((r) => r.slot === s && r.asset_id));
  let needs = scene.needs.filter((n) => n !== "photo" && n !== "recording");
  if (need && !full) needs = [need, ...needs];
  await studioDb().from("scenes").update({ asset_ids: ids, needs, updated_at: new Date().toISOString() }).eq("id", scene.id).eq("project_id", projectId);
}

export type AttachInput = { treatment: Treatment | null; creditLine: string; privacyChecked: boolean };

/** Attach to scene. Gate enforced here: rejected or unchecked photos never attach; small_only never full screen. */
export async function attachAsset(me: Member, t: Target & { sceneId: string }, assetId: string, input: AttachInput): Promise<R> {
  const target = await checkTarget(t);
  if ("ok" in target) return target;
  const scene = target.scene!;
  const need = mediaNeedFor(scene.kind, scene.spec)!;
  const a = await getAsset(assetId);
  if (!a) return no("That photo is not here.");
  const treatment = need === "photo" ? input.treatment : null;
  const problem = attachProblem(a, need, treatment);
  if (problem) return no(problem);
  if (!(await fileAlive(a.path))) return no(a.source === "upload" ? "This file was deleted by the 10-day cleanup. Upload it again." : "This photo was deleted by the 10-day cleanup. Press 'Fetch again' to get it back.");
  const credit = String(input.creditLine ?? "").trim();
  if (!credit) return no("Add a credit line.");
  if (a.source === "upload" && !input.privacyChecked && !a.private_data_checked_at) return no("Tick that you checked this for private details (phone numbers, prices, addresses).");
  const now = new Date().toISOString();
  const patch: Partial<AssetRow> = { credit_line: credit.slice(0, 500), treatment, auto_picked: false, updated_at: now };
  if (a.fetch_state === "ready" && a.fetch_error) patch.fetch_error = null;
  if (!a.project_id) patch.project_id = t.projectId;
  if (input.privacyChecked && !a.private_data_checked_at) {
    patch.private_data_checked_by = me.id;
    patch.private_data_checked_at = now;
  }
  await studioDb().from("assets").update(patch).eq("id", a.id);
  const { error } = await studioDb()
    .from("scene_assets")
    .upsert({ scene_id: scene.id, slot: t.slot, project_id: t.projectId, asset_id: a.id, state: "attached", created_by: me.id, updated_at: now }, { onConflict: "scene_id,slot" });
  if (error) throw new Error("Could not attach the photo");
  await refreshScene(t.projectId, scene);
  await addActivity(t.projectId, me.id, `${actorOf(me).name} put "${a.title}" on scene ${scene.idx}.`).catch(() => undefined);
  return { ok: true, data: undefined, message: `Attached to scene ${scene.idx}.` };
}

export async function removeFromScene(me: Member, t: Target & { sceneId: string }): Promise<R> {
  const target = await checkTarget(t);
  if ("ok" in target) return target;
  const scene = target.scene!;
  await studioDb().from("scene_assets").delete().eq("scene_id", scene.id).eq("slot", t.slot);
  await refreshScene(t.projectId, scene);
  await addActivity(t.projectId, me.id, `${actorOf(me).name} removed the photo from scene ${scene.idx}.`).catch(() => undefined);
  return { ok: true, data: undefined, message: "Removed." };
}

/** "Ask the owner for this photo": marks the slot "Owner photo needed" (only while nothing is attached). */
export async function markOwnerNeeded(me: Member, t: Target & { sceneId: string }, on: boolean): Promise<R> {
  const target = await checkTarget(t);
  if ("ok" in target) return target;
  const { data } = await studioDb().from("scene_assets").select("asset_id, state").eq("scene_id", t.sceneId).eq("slot", t.slot).maybeSingle();
  const row = data as { asset_id: string | null; state: string } | null;
  if (row?.asset_id) return no("This scene already has a photo. Remove it first.");
  if (on) {
    await studioDb().from("scene_assets").upsert({ scene_id: t.sceneId, slot: t.slot, project_id: t.projectId, asset_id: null, state: "owner_needed", created_by: me.id, updated_at: new Date().toISOString() }, { onConflict: "scene_id,slot" });
  } else if (row) {
    await studioDb().from("scene_assets").delete().eq("scene_id", t.sceneId).eq("slot", t.slot);
  }
  return { ok: true, data: undefined, message: on ? "Marked: the owner will supply this photo." : "Mark removed." };
}

/** Saves an edited credit line (the credits list updates by itself). */
export async function saveCredit(me: Member, assetId: string, credit: string): Promise<R> {
  const a = await getAsset(assetId);
  if (!a) return no("That photo is not here.");
  const text = String(credit ?? "").trim().slice(0, 500);
  if (!text) return no("Add a credit line.");
  await studioDb().from("assets").update({ credit_line: text, updated_at: new Date().toISOString() }).eq("id", a.id);
  void me;
  return { ok: true, data: undefined, message: "Credit saved." };
}

// ---------------------------------------------------------------- saved images (owner approved 15/12/2026)

/** Keeps these stored files for good: no 10-day deletion (saved images only). */
async function keepFiles(paths: (string | null | undefined)[]): Promise<void> {
  const list = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  const db = studioDb();
  for (let i = 0; i < list.length; i += 40) {
    const { error } = await db.from("media_files").update({ retention: "keep", expires_at: null }).in("path", list.slice(i, i + 40)).is("deleted_at", null);
    if (error) throw new Error("Could not keep the photo's files");
  }
}

async function savedCount(): Promise<number> {
  const { count, error } = await studioDb().from("assets").select("id", { count: "exact", head: true }).not("saved_at", "is", null);
  if (error) throw new Error("Could not read Saved images");
  return count ?? 0;
}

/** "Save for future videos": the photo goes into Saved images and its files are kept (owner and editors). */
export async function saveImage(me: Member, assetId: string): Promise<R> {
  const a = await getAsset(assetId);
  if (!a) return no("That photo is not here.");
  if (a.saved_at) return { ok: true, data: undefined, message: "Already in Saved images." };
  const problem = saveProblem(a, await fileAlive(a.path), await savedCount());
  if (problem) return no(problem);
  await keepFiles([a.path, a.preview_path, a.card_path, a.cutout_path]);
  const now = new Date().toISOString();
  const { error } = await studioDb().from("assets").update({ saved_at: now, saved_by: me.id, updated_at: now }).eq("id", a.id);
  if (error) throw new Error("Could not save the photo");
  return { ok: true, data: undefined, message: "Saved for future videos. It will not be deleted by the 10-day cleanup." };
}

function keepText(hours: number): string {
  return hours % 24 === 0 && hours >= 48 ? `${hours / 24} days` : `${hours} hours`;
}

/** "Remove from Saved images": its files go back to the normal 10-day clean-up, counted from now. */
export async function unsaveImage(me: Member, assetId: string): Promise<R> {
  const a = await getAsset(assetId);
  if (!a) return no("That photo is not here.");
  if (!a.saved_at) return { ok: true, data: undefined, message: "Not in Saved images." };
  const settings = await getSettings();
  const expires = new Date(Date.now() + settings.working_files_keep_hours * 3600_000).toISOString();
  const list = [a.path, a.preview_path, a.card_path, a.cutout_path].filter((p): p is string => Boolean(p));
  if (list.length) {
    const { error } = await studioDb().from("media_files").update({ retention: "working", expires_at: expires }).in("path", list).is("deleted_at", null);
    if (error) throw new Error("Could not update the photo's files");
  }
  await studioDb().from("assets").update({ saved_at: null, saved_by: null, updated_at: new Date().toISOString() }).eq("id", a.id);
  void me;
  return { ok: true, data: undefined, message: `Removed from Saved images. Its file is deleted in ${keepText(settings.working_files_keep_hours)}.` };
}

export type SavedImagesView = { items: AssetView[]; count: number; limit: number };

/** Saved images, newest first; `words` searches the title, author and credit. */
export async function savedImages(words = "", max = 60): Promise<SavedImagesView> {
  let q = studioDb().from("assets").select(ASSET_COLUMNS).not("saved_at", "is", null);
  const w = words.replace(/[%_,()*\\]/g, " ").trim().slice(0, 80);
  if (w) q = q.or(`title.ilike.*${w}*,author.ilike.*${w}*,credit_line.ilike.*${w}*`);
  const { data, error } = await q.order("saved_at", { ascending: false }).limit(Math.min(Math.max(max, 1), SAVED_IMAGES_LIMIT));
  if (error) throw new Error("Could not read Saved images");
  const items = await assetViews(((data ?? []) as AssetRow[]).map(normalise));
  return { items, count: await savedCount(), limit: SAVED_IMAGES_LIMIT };
}

// ---------------------------------------------------------------- media library (/assets)

export type LibraryFilter = { projectId: string | null; kind: AssetKind | null; file: "here" | "deleted" | null; saved?: boolean };
export type LibraryItem = AssetView & { projectTitle: string | null; usedIn: { projectId: string; projectTitle: string; sceneIdx: number }[] };
export type LibraryView = { items: LibraryItem[]; projects: { id: string; title: string }[]; total: number; savedCount: number; savedLimit: number };

const LIBRARY_LIMIT = 120;

/** Everything collected, newest first, across videos. Records stay after files are deleted (rule 6). */
export async function libraryView(f: LibraryFilter): Promise<LibraryView> {
  let q = studioDb().from("assets").select(ASSET_COLUMNS);
  if (f.projectId) q = q.eq("project_id", f.projectId);
  if (f.kind) q = q.eq("kind", f.kind);
  if (f.saved) q = q.not("saved_at", "is", null);
  const { data, error } = await q.order(f.saved ? "saved_at" : "created_at", { ascending: false }).limit(f.saved ? SAVED_IMAGES_LIMIT : LIBRARY_LIMIT);
  if (error) throw new Error("Could not read the media library");
  const rows = ((data ?? []) as AssetRow[]).map(normalise);
  let views = await assetViews(rows);
  if (f.file === "here") views = views.filter((v) => v.fetchState !== "failed" && !v.fileGone);
  if (f.file === "deleted") views = views.filter((v) => v.fileGone);
  const ids = views.map((v) => v.id);
  const uses: SceneAssetRow[] = [];
  if (ids.length) {
    const { data: sa } = await studioDb().from("scene_assets").select("scene_id, slot, project_id, asset_id, state").in("asset_id", ids);
    uses.push(...((sa ?? []) as SceneAssetRow[]));
  }
  const sceneIds = [...new Set(uses.map((u) => u.scene_id))];
  const idxOf = new Map<string, number>();
  if (sceneIds.length) {
    const { data: sc } = await studioDb().from("scenes").select("id, idx").in("id", sceneIds);
    for (const s of (sc ?? []) as { id: string; idx: number }[]) idxOf.set(s.id, s.idx);
  }
  const { data: pr } = await studioDb().from("projects").select("id, title, archived_at").order("created_at", { ascending: false }).limit(200);
  const projects = ((pr ?? []) as { id: string; title: string; archived_at: string | null }[]);
  const titleOf = new Map(projects.map((p) => [p.id, p.title]));
  const items: LibraryItem[] = views.map((v) => ({
    ...v,
    projectTitle: v.projectId ? (titleOf.get(v.projectId) ?? null) : null,
    usedIn: uses
      .filter((u) => u.asset_id === v.id && idxOf.has(u.scene_id))
      .map((u) => ({ projectId: u.project_id, projectTitle: titleOf.get(u.project_id) ?? "A video", sceneIdx: idxOf.get(u.scene_id)! }))
      .sort((a, b) => a.sceneIdx - b.sceneIdx),
  }));
  return { items, projects: projects.filter((p) => !p.archived_at).map((p) => ({ id: p.id, title: p.title })), total: items.length, savedCount: await savedCount(), savedLimit: SAVED_IMAGES_LIMIT };
}

export type SceneTarget = { sceneId: string; idx: number; kind: string; need: "photo" | "recording"; description: string; slots: { slot: Slot; filled: boolean }[] };

/** "Use in a project": the scenes of a video that take a photo or a recording, with which slots are filled. */
export async function mediaTargets(projectId: string): Promise<R<SceneTarget[]>> {
  const bad = await openProject(projectId);
  if (bad) return bad;
  const plan = await getPlan(projectId);
  if (!plan) return no("This video has no scene plan yet. Plan the scenes first.");
  const [scenes, slots] = await Promise.all([listScenes(plan.id), slotRows(projectId)]);
  const out: SceneTarget[] = [];
  for (const s of scenes) {
    const need = mediaNeedFor(s.kind, s.spec);
    if (!need) continue;
    out.push({
      sceneId: s.id,
      idx: s.idx,
      kind: s.kind,
      need,
      description: s.description.slice(0, 160),
      slots: slotsFor(s.kind).map((slot) => ({ slot, filled: slots.some((x) => x.scene_id === s.id && x.slot === slot && x.asset_id) })),
    });
  }
  return { ok: true, data: out };
}
