import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { rowsByPath } from "@/lib/media-lookup";
import { startJob, loadJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { burnCaptionsFor } from "@/lib/captions";
import { isActive, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { getProject } from "@/lib/projects";
import { getChannelById } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { addActivity, getSteps, setStep, type Actor } from "@/lib/steps";
import { activityText, checkAction, type Step } from "@/lib/steps-core";
import { getAlignment, getChapters, getCurrentVoiceover, signedUrlFor } from "@/lib/voiceovers";
import { effectiveSentences } from "@/lib/timings-core";
import { getPlan, listScenes, type PlanRow, type SceneRow } from "@/lib/scenes";
import { planChapters, type TimedSentence } from "@/lib/scenes/edit";
import { onScreenTexts, spellingProblems } from "@/lib/scenes/validate";
import { loadSpeller } from "@/lib/spell";
import { secretStatus } from "@/lib/secrets";
import { guardContent } from "@/lib/content-check-server";
import { registerFile } from "@/lib/storage";
import { isStudioPath } from "@/lib/media-paths";
import type { Member } from "@/lib/members";
import { sidesForWorker } from "@/lib/recordings";
import { footageProblems } from "@/lib/recordings-core";
import { isLook, validateSpec } from "@/lib/scenes/schema";
import { paintAllQuote, type PaintAllQuote } from "@/lib/ai";
import { markUsesAi } from "@/lib/uses-ai";
import { AUTO_PASSED } from "@/lib/auto/voice-check-core";
import type { MissingMedia } from "@/lib/auto/render-check-core";
import { SOUND_KEY, changedScenes, compareWithBuild, pictureHash, rebuildMode, soundHash, soundInputs, type SlotKeys } from "@/lib/editor-core";
import {
  DEFAULT_SOUND,
  MUSIC_SECONDS,
  MUSIC_USD_PER_MINUTE,
  RENDER_COLUMNS,
  blocksFull,
  downloadName,
  failedSceneText,
  musicCostInr,
  musicUploadProblem,
  qcProblems,
  spellingCheck,
  splitParts,
  workerScenes,
  isManualKey,
  MANUAL_TICKS,
  wordsAt,
  type AssetIn,
  type AutoCheck,
  type FrameMeta,
  type MediaReadiness,
  type MusicMeta,
  type RenderKind,
  type RenderPart,
  type RenderRow,
  type SlotIn,
  type SoundSettings,
  type TickRow,
} from "@/lib/render-core";

/**
 * Phase 9 — the video builder on the app side. All drawing and sound work runs on the worker (never on Vercel):
 * this file prepares the worker's input, stores what comes back and enforces STOP 2 (only the owner approves the
 * 2-minute sample — checked here, whatever the screen shows). Renders are deleted by the 10-day cleanup (rule 6):
 * the full video is registered as `final`, the sample as `working`.
 */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data: T; message?: string };
const no = (error: string): Fail => ({ ok: false, error });

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

function num(v: unknown): number | null {
  const x = Number(v);
  return v === null || v === undefined || !Number.isFinite(x) ? null : x;
}

function normalise(r: RenderRow): RenderRow {
  return {
    ...r,
    t_end: num(r.t_end),
    duration_video: num(r.duration_video),
    duration_audio: num(r.duration_audio),
    lufs: num(r.lufs),
    true_peak_db: num(r.true_peak_db),
    bytes: num(r.bytes),
    auto_checks: Array.isArray(r.auto_checks) ? r.auto_checks : [],
    frames: Array.isArray(r.frames) ? r.frames : [],
    more_frames: Array.isArray(r.more_frames) ? r.more_frames : [],
    parts: Array.isArray(r.parts) ? r.parts : [],
    sound: r.sound && typeof r.sound === "object" ? r.sound : {},
    scene_hashes: hashesFrom(r.scene_hashes),
  };
}

/** { scene id: hash } from the database or a worker result; anything else is dropped. */
export function hashesFrom(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, h] of Object.entries(v as Record<string, unknown>)) if (typeof h === "string" && h.length <= 80 && k.length <= 64) out[k] = h;
  return out;
}

/** Phase 12: each scene's small late frame (320×180) from a build, shown on the editor's timeline. */
async function saveThumbs(projectId: string, v: unknown): Promise<void> {
  if (!Array.isArray(v)) return;
  const db = studioDb();
  for (const t of v.slice(0, 500) as { scene_id?: unknown; path?: unknown }[]) {
    if (typeof t?.scene_id !== "string" || typeof t.path !== "string" || !isStudioPath(t.path) || !t.path.startsWith(`projects/${projectId}/`)) continue;
    await db.from("scenes").update({ thumb_path: t.path }).eq("id", t.scene_id).eq("project_id", projectId);
  }
}

export async function getRender(id: string): Promise<RenderRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("renders").select(RENDER_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the render");
  return data ? normalise(data as RenderRow) : null;
}

async function latestRender(projectId: string, kind: RenderKind): Promise<RenderRow | null> {
  const { data, error } = await studioDb().from("renders").select(RENDER_COLUMNS).eq("project_id", projectId).eq("kind", kind).order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error("Could not read the renders");
  const row = ((data ?? []) as RenderRow[])[0];
  return row ? normalise(row) : null;
}

async function patchRender(id: string, patch: Partial<RenderRow>): Promise<void> {
  await studioDb()
    .from("renders")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
}

/** A render still marked "building" whose job has ended badly is failed (the worker callback only reports good ends). */
async function synced(r: RenderRow | null): Promise<{ render: RenderRow | null; job: JobRow | null }> {
  if (!r) return { render: null, job: null };
  const job = r.job_id ? await loadJob(r.job_id).catch(() => null) : null;
  if (r.status !== "building") return { render: r, job };
  // A film in two halves: any half that ended badly fails the build.
  const joined = r.parts.length > 0 && r.parts.every((p) => p.done);
  const watch: JobRow[] = job ? [job] : [];
  if (r.parts.length && !joined) {
    for (const p of r.parts) {
      if (p.job_id && p.job_id !== r.job_id) {
        const pj = await loadJob(p.job_id).catch(() => null);
        if (pj) watch.push(pj);
      }
    }
  }
  const bad = watch.find((j) => !isActive(j.status) && j.status !== "done");
  if (bad) {
    await patchRender(r.id, { status: "failed" });
    return { render: { ...r, status: "failed" }, job: bad };
  }
  if (job && job.status === "done" && !r.video_path && (!r.parts.length || joined)) {
    // The callback normally stores the result; do it here if it was missed.
    await onRenderComplete(job, (job.result ?? {}) as Record<string, unknown>).catch(() => null);
    return { render: await getRender(r.id), job };
  }
  return { render: r, job };
}

// ---------------------------------------------------------------- inputs

type ProjectSound = SoundSettings & { musicTrackId: string | null };

async function soundOf(projectId: string): Promise<ProjectSound> {
  const { data } = await studioDb()
    .from("projects")
    .select("sfx_enabled, sfx_level_db, music_enabled, music_track_id, music_under_voice_db, music_fade_in, music_fade_out, music_loop")
    .eq("id", projectId)
    .maybeSingle();
  const p = (data ?? {}) as Record<string, unknown>;
  return {
    sfxEnabled: typeof p.sfx_enabled === "boolean" ? p.sfx_enabled : DEFAULT_SOUND.sfxEnabled,
    sfxLevelDb: num(p.sfx_level_db) ?? DEFAULT_SOUND.sfxLevelDb,
    musicEnabled: p.music_enabled === true,
    musicUnderDb: num(p.music_under_voice_db) ?? DEFAULT_SOUND.musicUnderDb,
    fadeIn: num(p.music_fade_in) ?? DEFAULT_SOUND.fadeIn,
    fadeOut: num(p.music_fade_out) ?? DEFAULT_SOUND.fadeOut,
    loop: typeof p.music_loop === "boolean" ? p.music_loop : DEFAULT_SOUND.loop,
    musicTrackId: typeof p.music_track_id === "string" ? p.music_track_id : null,
  };
}

/** Phase 12: the project's sound settings (the editor's undo/redo works on them). */
export async function projectSound(projectId: string): Promise<ProjectSound> {
  return soundOf(projectId);
}

/** Looks the worker can draw (Phase 9: doodle; Phase 10: cards and maps; Phase 11: AI-painted). */
const BUILT_LOOKS: string[] = ["doodle", "cards", "maps", "painted"];

async function goneSet(paths: string[], now = Date.now()): Promise<Set<string>> {
  const want = [...new Set(paths.filter(Boolean))];
  if (!want.length) return new Set();
  const db = studioDb();
  const rows = (await rowsByPath(want, (batch) => db.from("media_files").select("path, expires_at, deleted_at").in("path", batch))) as { path: string; expires_at: string | null; deleted_at: string | null }[];
  const alive = new Set(rows.filter((r) => !r.deleted_at && !(r.expires_at && new Date(r.expires_at).getTime() <= now)).map((r) => r.path));
  return new Set(want.filter((p) => !alive.has(p)));
}

async function mediaFor(projectId: string, scenes: SceneRow[]) {
  const { data: slotData } = await studioDb().from("scene_assets").select("scene_id, slot, asset_id").eq("project_id", projectId);
  const slots = (slotData ?? []) as SlotIn[];
  const ids = [...new Set(slots.map((s) => s.asset_id).filter((x): x is string => Boolean(x)))];
  let assets: AssetIn[] = [];
  if (ids.length) {
    const { data } = await studioDb().from("assets").select("id, path, card_path, cutout_path, treatment, crop, gate, width, fetch_state, kind").in("id", ids);
    assets = (data ?? []) as AssetIn[];
  }
  const gone = await goneSet(assets.flatMap((a) => [a.path, a.card_path, a.cutout_path].filter((p): p is string => Boolean(p))));
  return workerScenes(
    scenes.map((s) => ({ id: s.id, idx: s.idx, chapter_no: s.chapter_no ?? 1, t0: s.t0, t1: s.t1, kind: s.kind, spec: s.spec ?? {}, spec_hash: s.spec_hash, description: s.description ?? "" })),
    slots,
    assets,
    (p) => gone.has(p),
  );
}

type MusicTrackRow = {
  id: string;
  project_id: string;
  asset_id: string | null;
  source: "upload" | "ai";
  title: string;
  artist: string;
  licence_note: string;
  credit_line: string;
  prompt: string | null;
  duration_seconds: number | null;
  lufs: number | null;
  cost_inr: number;
  state: "checking" | "ready" | "failed";
  job_id: string | null;
  created_at: string;
};
const TRACK_COLUMNS = "id, project_id, asset_id, source, title, artist, licence_note, credit_line, prompt, duration_seconds, lufs, cost_inr, state, job_id, created_at";

async function trackOf(id: string | null): Promise<(MusicTrackRow & { path: string | null }) | null> {
  if (!id) return null;
  const { data } = await studioDb().from("music_tracks").select(TRACK_COLUMNS).eq("id", id).maybeSingle();
  const t = data as MusicTrackRow | null;
  if (!t) return null;
  let path: string | null = null;
  if (t.asset_id) {
    const { data: a } = await studioDb().from("assets").select("path").eq("id", t.asset_id).maybeSingle();
    path = (a as { path: string | null } | null)?.path ?? null;
  }
  return { ...t, duration_seconds: num(t.duration_seconds), lufs: num(t.lufs), cost_inr: num(t.cost_inr) ?? 0, path };
}

type Readiness = {
  planApproved: boolean;
  voiceAccepted: boolean;
  media: MediaReadiness;
  look: string | null;
  problem: string | null;
  /** Cards look: footage scenes whose side recording or section is missing (blocks the full video). */
  footage: string[];
  /** Phase 11: AI pictures / clips in use (an unpainted scene blocks the full video), and "Paint all missing". */
  ai: MediaReadiness;
  aiPictures: { needed: number; ready: number };
  paint: PaintAllQuote | null;
};

type Prepared = {
  plan: PlanRow;
  data: Record<string, unknown>;
  files: Record<string, string>;
  media: MediaReadiness;
  /** Phase 11: AI pictures / clips in use; an unpainted one is a placeholder in the sample. */
  ai: MediaReadiness;
  sound: ProjectSound;
  /** Phase 12: { scene id: picture hash, "_sound": sound hash } — what this build is made from. */
  hashes: Record<string, string>;
};

/** Each scene's picture hash (sent to the worker as `edit_hash`) plus the sound hash under "_sound". */
function hashesFor(plan: Pick<PlanRow, "look" | "character_style">, scenes: { id: string; kind: string; spec: Record<string, unknown>; t0: number; t1: number; slots?: Record<string, { asset_id?: string; made?: string; crop?: unknown }> }[], sound: ProjectSound): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of scenes) out[s.id] = pictureHash(s, plan.look, plan.character_style);
  out[SOUND_KEY] = soundHash(soundInputs(sound, sound.musicTrackId), scenes);
  return out;
}

/** Everything a build needs, or the plain sentence saying what is missing. */
async function prepare(projectId: string, kind: RenderKind): Promise<Prepared | Fail> {
  const project = await getProject(projectId);
  if (!project) return no("That video is not here.");
  if (project.archived_at) return no("This video is archived. Restore it first.");
  const [plan, vo, align, channel] = await Promise.all([getPlan(projectId), getCurrentVoiceover(projectId), getAlignment(projectId), getChannelById(project.channel_id)]);
  if (!plan || plan.status !== "approved") return no("Approve the scene plan (step 4) first.");
  if (!BUILT_LOOKS.includes(plan.look)) return no(`The ${plan.look} look is built in a later phase. Switch the scene plan to another look to build now.`);
  if (!vo || !vo.accepted_at || !align || align.voiceover_id !== vo.id) return no("Check and accept the voiceover first.");
  if (!channel) return no("The channel for this video is gone.");
  const voice = vo.wav_path ?? vo.original_path;
  if (!voice || (await goneSet([voice])).size) return no("The voiceover file was deleted by the 10-day cleanup. Upload it again on the Voice tab.");
  const scenes = await listScenes(plan.id);
  if (!scenes.length) return no("There are no scenes yet.");
  const eff = effectiveSentences(align.sentences, align.overrides);
  const sentences: TimedSentence[] = eff.map((s) => ({ i: s.i, text: s.text, t0: Number(s.t0) || 0, t1: Number(s.t1) || 0 }));
  const d = Number(align.duration_seconds);
  const duration = d > 0 ? d : (sentences[sentences.length - 1]?.t1 ?? 0);
  if (!(duration > 0)) return no("Check the voiceover first.");
  const chapters = planChapters(await getChapters(projectId), sentences, duration, project.title).map((c) => ({ no: c.no, title: c.title, t0: c.t0 }));
  const built = await mediaFor(projectId, scenes);
  if (kind === "full" && (blocksFull(built.media) || blocksFull(built.ai))) {
    const first = [...built.media.missing, ...built.ai.missing].sort((a, b) => a.idx - b.idx).find((m) => m.need === "photo" || m.need === "ai_picture" || m.need === "ai_clip")!;
    if (first.need === "ai_picture") return no(`Scene ${first.idx} still needs its AI picture. Paint it on the Scenes tab (or press “Paint all missing” here) — the full video cannot use a placeholder.`);
    if (first.need === "ai_clip") return no(`Scene ${first.idx} still needs its AI clip. Make it and press Use on the Scenes tab — the full video cannot use a placeholder.`);
    return no(`Scene ${first.idx} still needs a photo. Add it on the Photos tab — the full video cannot use a “Photo missing” placeholder.`);
  }
  const sound = await soundOf(projectId);
  const files: Record<string, string> = { ...built.files, voice };
  let music: Record<string, unknown> | null = null;
  if (sound.musicEnabled) {
    const track = await trackOf(sound.musicTrackId);
    if (!track || track.state !== "ready" || !track.path) return no("Background music is on but no track is ready. Upload or make a track, or switch music off.");
    if ((await goneSet([track.path])).size) return no("The music track was deleted by the 10-day cleanup. Upload or make it again, or switch music off.");
    files.music = track.path;
    music = { file: "music", under_db: sound.musicUnderDb, fade_in: sound.fadeIn, fade_out: sound.fadeOut, loop: sound.loop, title: track.title };
  }
  // Cards look: the sides with their recordings, sections and close-ups (Phase 10). The full video needs every footage
  // scene's side recording and section; the sample shows a quiet panel instead.
  let sides: Awaited<ReturnType<typeof sidesForWorker>>["sides"] | null = null;
  if (plan.look === "cards") {
    const sw = await sidesForWorker(projectId);
    const problems = footageProblems(
      scenes.map((s) => ({ idx: s.idx, kind: s.kind, spec: s.spec ?? {} })),
      sw.sides.map((x) => ({ slot: x.slot, name: x.name, hasRecording: Boolean(x.asset_id), gone: sw.gone.includes(x.slot), sections: x.sections.map((q) => q.name) })),
    );
    if (kind === "full" && problems.length) return no(problems[0]!);
    sides = sw.sides;
    Object.assign(files, sw.files);
  }
  // Hook captions are checked against the spoken words (first minute only, to keep the request small).
  const hooks = scenes.filter((s) => s.kind === "hook");
  const words = hooks.length
    ? eff.flatMap((x) => (x.words ?? []).map(([w, a, b]) => [w, Number(a), Number(b)] as [string, number, number])).filter(([, a]) => a <= Math.max(...hooks.map((h) => h.t1)) + 1)
    : [];
  const hashes = hashesFor(plan, built.scenes, sound);
  for (const ws of built.scenes) ws.edit_hash = hashes[ws.id];
  // Burned-in captions (project choice on the Captions card), with the Phase 12 hand fixes applied.
  const captions = await burnCaptionsFor(projectId, eff.flatMap((x) => (x.words ?? []).map(([w, a, b]) => ({ w: String(w), s: Number(a) || 0, e: Number(b) || 0 }))));
  const data: Record<string, unknown> = {
    look: plan.look,
    ...(sides ? { sides } : {}),
    ...(words.length ? { words } : {}),
    scenes: built.scenes,
    chapters,
    channel_name: channel.name,
    character_style: plan.character_style,
    duration,
    pauses: (align.pauses ?? []).map(([a, b]) => [Number(a), Number(b)]),
    sound: { sfx_enabled: sound.sfxEnabled, sfx_level_db: sound.sfxLevelDb, ...(music ? { music } : {}) },
    min_seconds: project.is_test ? 0 : (channel.min_length_seconds ?? 0), // test videos skip the channel minimum (Phase 17)
    ...(captions ? { captions } : {}),
  };
  return { plan, data, files, media: built.media, ai: built.ai, sound, hashes };
}

// ---------------------------------------------------------------- the Build tab

export type RenderCardView = {
  render: RenderRow;
  job: JobView | null;
  expiresAt: string | null;
  /** When someone downloaded the video (keep rule 2: a full video is kept until then). */
  downloadedAt: string | null;
  failure: { what: string; try: string } | null;
  sheetUrl: string | null;
  approverName: string | null;
};

export type MusicView = {
  track: (MusicTrackRow & { path: string | null }) | null;
  job: JobView | null;
  elevenConnected: boolean;
  usdPerMinute: number;
  usdInrRate: number;
};

export type BuildView = {
  readiness: Readiness;
  sound: ProjectSound;
  music: MusicView;
  sample: RenderCardView | null;
  full: RenderCardView | null;
  step5: Step | null;
  step6: Step | null;
  sampleApproved: boolean;
};

async function cardView(r: RenderRow | null, sceneNames: Map<number, string>): Promise<RenderCardView | null> {
  const s = await synced(r);
  if (!s.render) return null;
  const render = s.render;
  let expiresAt: string | null = null;
  let downloadedAt: string | null = null;
  if (render.video_path) {
    const { data } = await studioDb().from("media_files").select("expires_at, downloaded_at").eq("path", render.video_path).maybeSingle();
    expiresAt = (data as { expires_at: string | null } | null)?.expires_at ?? null;
    downloadedAt = (data as { downloaded_at?: string | null } | null)?.downloaded_at ?? null;
  }
  let failure: RenderCardView["failure"] = null;
  if (render.status === "failed") {
    failure = render.failed_scene ? failedSceneText(render.failed_scene, sceneNames.get(render.failed_scene) ?? "") : s.job ? { what: s.job.error_what ?? "The video could not be built.", try: s.job.error_try ?? "Try again." } : null;
  }
  let approverName: string | null = null;
  if (render.approved_by) {
    const { data } = await studioDb().from("members").select("display_name, email").eq("id", render.approved_by).maybeSingle();
    const m = data as { display_name: string | null; email: string } | null;
    approverName = m ? m.display_name || m.email : null;
  }
  return { render, job: s.job ? toView(s.job) : null, expiresAt, downloadedAt, failure, sheetUrl: render.sheet_path ? await signedUrlFor(render.sheet_path) : null, approverName };
}

async function priceUsdPerMinute(): Promise<number> {
  const { data } = await studioDb().from("price_table").select("price_usd").eq("key", "elevenlabs.music").maybeSingle();
  return num((data as { price_usd: number | null } | null)?.price_usd) ?? MUSIC_USD_PER_MINUTE;
}

async function elevenConnected(): Promise<boolean> {
  try {
    return (await secretStatus()).some((s) => s.name === "elevenlabs_api_key" && s.connected);
  } catch {
    return false;
  }
}

export async function buildView(projectId: string): Promise<BuildView | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const [plan, vo, align, steps, sound, settings, usdPerMinute, eleven, sample, full] = await Promise.all([
    getPlan(projectId),
    getCurrentVoiceover(projectId),
    getAlignment(projectId),
    getSteps(projectId),
    soundOf(projectId),
    getSettings(),
    priceUsdPerMinute(),
    elevenConnected(),
    latestRender(projectId, "sample"),
    latestRender(projectId, "full"),
  ]);
  const scenes = plan ? await listScenes(plan.id) : [];
  const built = scenes.length ? await mediaFor(projectId, scenes) : null;
  const names = new Map(scenes.map((s) => [s.idx, s.description ?? ""]));
  const planApproved = plan?.status === "approved";
  const voiceAccepted = Boolean(vo?.accepted_at && align && align.voiceover_id === vo.id);
  let footage: string[] = [];
  if (plan?.look === "cards" && scenes.length) {
    const sw = await sidesForWorker(projectId);
    footage = footageProblems(
      scenes.map((s) => ({ idx: s.idx, kind: s.kind, spec: s.spec ?? {} })),
      sw.sides.map((x) => ({ slot: x.slot, name: x.name, hasRecording: Boolean(x.asset_id), gone: sw.gone.includes(x.slot), sections: x.sections.map((q) => q.name) })),
    );
  }
  const readiness: Readiness = {
    footage,
    planApproved,
    voiceAccepted,
    media: built?.media ?? { needed: 0, ready: 0, missing: [] },
    ai: built?.ai ?? { needed: 0, ready: 0, missing: [] },
    aiPictures: (() => {
      const needed = scenes.filter((s) => s.kind === "ai_picture").length;
      return { needed, ready: needed - (built?.ai.missing.filter((m) => m.need === "ai_picture").length ?? 0) };
    })(),
    paint: scenes.some((s) => s.kind === "ai_picture") ? await paintAllQuote(projectId).catch(() => null) : null,
    look: plan?.look ?? null,
    problem: !planApproved ? "Approve the scene plan (step 4) first." : !voiceAccepted ? "Check and accept the voiceover first." : plan && !BUILT_LOOKS.includes(plan.look) ? `The ${plan.look} look is built in a later phase.` : null,
  };
  const track = await trackOf(sound.musicTrackId);
  let musicJob: JobView | null = null;
  if (track?.job_id && track.state === "checking") {
    const j = await loadJob(track.job_id).catch(() => null);
    if (j && !isActive(j.status) && j.status !== "done") {
      await studioDb().from("music_tracks").update({ state: "failed" }).eq("id", track.id);
      track.state = "failed";
    } else if (j && j.status === "done") {
      await onMusicComplete(j, (j.result ?? {}) as Record<string, unknown>).catch(() => null);
      Object.assign(track, (await trackOf(track.id)) ?? {});
    }
    musicJob = j ? toView(j) : null;
  }
  const [sampleCard, fullCard] = await Promise.all([cardView(sample, names), cardView(full, names)]);
  const step5 = steps.find((s) => s.step_no === 5) ?? null;
  return {
    readiness,
    sound,
    music: { track, job: musicJob, elevenConnected: eleven, usdPerMinute, usdInrRate: settings.usd_inr_rate },
    sample: sampleCard,
    full: fullCard,
    step5,
    step6: steps.find((s) => s.step_no === 6) ?? null,
    sampleApproved: step5?.state === "done" && sampleCard?.render.status === "approved",
  };
}

// ---------------------------------------------------------------- starting builds

async function startRenderJob(
  me: Member,
  projectId: string,
  kind: RenderKind,
  p: Prepared,
  opts: { linkStep?: boolean; soundExtra?: Record<string, unknown> } = {},
): Promise<Ok<{ renderId: string; jobId: string }> | Fail> {
  const db = studioDb();
  const { data: row, error } = await db
    .from("renders")
    .insert({
      project_id: projectId,
      kind,
      look: p.plan.look,
      plan_id: p.plan.id,
      status: "building",
      sound: { ...(p.data.sound as Record<string, unknown>), ...(opts.soundExtra ?? {}) },
      scene_hashes: p.hashes,
      created_by: me.id,
    })
    .select(RENDER_COLUMNS)
    .single();
  if (error || !row) throw new Error("render not saved");
  const render = normalise(row as RenderRow);
  const parts = kind === "full" ? splitParts(p.data.scenes as { t0: number }[], Number(p.data.duration)) : null;
  const actor = actorOf(me);
  const failed = async (message: string, reason?: string) => {
    await patchRender(render.id, { status: "failed" });
    return no(reason === "not_connected" ? NOT_CONNECTED_MESSAGE : message);
  };
  if (parts) {
    const made: RenderPart[] = [];
    for (const part of parts) {
      const r = await startJob({
        type: "render.full",
        projectId,
        title: `Building the full video — part ${part.no} of 2`,
        input: { ...p.data, render_id: render.id, part },
        files: p.files,
        actor,
      });
      if (!r.ok) return failed(r.message, r.reason);
      made.push({ no: part.no, job_id: r.jobId, path: null, done: false });
    }
    await patchRender(render.id, { parts: made, job_id: made[0]!.job_id });
    await setStep(projectId, 6, "running", "Building the full video in two halves.", { actor, activity: `${actor.name} started building the full video (two halves).` }).catch(() => null);
    return { ok: true, data: { renderId: render.id, jobId: made[0]!.job_id! } };
  }
  const r = await startJob({
    type: kind === "sample" ? "render.sample" : "render.full",
    projectId,
    stepNo: opts.linkStep === false ? null : kind === "sample" ? 5 : 6,
    title: kind === "sample" ? "Building the 2-minute sample" : "Building the full video",
    input: { ...p.data, render_id: render.id },
    files: p.files,
    actor,
  });
  if (!r.ok) return failed(r.message, r.reason);
  await patchRender(render.id, { job_id: r.jobId });
  return { ok: true, data: { renderId: render.id, jobId: r.jobId } };
}

async function supersede(projectId: string, kind: RenderKind, keep: string): Promise<void> {
  await studioDb().from("renders").update({ status: "superseded", updated_at: new Date().toISOString() }).eq("project_id", projectId).eq("kind", kind).neq("id", keep).neq("status", "building");
}

async function building(projectId: string, kind: RenderKind): Promise<boolean> {
  const r = (await synced(await latestRender(projectId, kind))).render;
  return r?.status === "building";
}

/** Auto video (Phase A5): the scenes this build draws as a placeholder ("Photo missing" and the like), with their start. */
function missingMedia(p: Prepared): MissingMedia[] {
  const t0 = new Map((p.data.scenes as { idx: number; t0: number }[]).map((s) => [s.idx, Number(s.t0) || 0]));
  return [...p.media.missing, ...p.ai.missing].map((m) => ({ idx: m.idx, t0: t0.get(m.idx) ?? 0, need: m.need })).sort((a, b) => a.t0 - b.t0);
}

/** "Build 2-minute sample" (any member). Photos still missing become a grey "Photo missing" card in the sample only. */
export async function startSample(me: Member, projectId: string): Promise<Ok<{ renderId: string; jobId: string }> | Fail> {
  const steps = await getSteps(projectId);
  if (steps.find((s) => s.step_no === 4)?.state !== "done") return no("Approve the scene plan (step 4) first.");
  if (await building(projectId, "sample")) return no("The sample is already building. Wait for it to finish.");
  const p = await prepare(projectId, "sample");
  if (!("plan" in p)) return p;
  const r = await startRenderJob(me, projectId, "sample", p, { soundExtra: { missing_media: missingMedia(p) } });
  if (r.ok) await supersede(projectId, "sample", r.data.renderId);
  return r.ok ? { ...r, message: "Building the 2-minute sample." } : r;
}

/** "Build full video": locked until the owner approved the sample (STOP 2) — checked here on the server. */
export async function startFull(me: Member, projectId: string): Promise<Ok<{ renderId: string; jobId: string }> | Fail> {
  const steps = await getSteps(projectId);
  const sample = await latestRender(projectId, "sample");
  if (steps.find((s) => s.step_no === 5)?.state !== "done" || sample?.status !== "approved") return no("Approve the 2-minute sample first.");
  if (await building(projectId, "full")) return no("The full video is already building. Wait for it to finish.");
  const p = await prepare(projectId, "full");
  if (!("plan" in p)) return p;
  if (sample.plan_id && sample.plan_id !== p.plan.id) return no("The scene plan changed after the sample was approved. Build the sample again for the owner.");
  const current = (p.data.scenes as { id: string; t0: number }[]).map((w) => ({ id: w.id, t0: w.t0, hash: p.hashes[w.id] ?? "" }));
  if (changeSinceApproval(sample, current)?.big) return no(TOO_MANY_CHANGED);
  const r = await startRenderJob(me, projectId, "full", p);
  if (r.ok) await supersede(projectId, "full", r.data.renderId);
  return r.ok ? { ...r, message: "Building the full video." } : r;
}

// ---------------------------------------------------------------- STOP 2

function sampleSummary(r: RenderRow): string[] {
  const lines = [`2-minute sample: ${r.t_end ? `${Math.floor(r.t_end / 60)}:${String(Math.round(r.t_end % 60)).padStart(2, "0")}` : "built"}.`];
  for (const c of r.auto_checks.slice(0, 6)) lines.push(`${c.ok ? "OK" : "Check"} — ${c.line}`);
  return lines;
}

/**
 * Owner only (checked here). Approves the latest built sample; the full video unlocks.
 * `automatic` (auto video, owner rule G5): the run's automatic check passed the sample on behalf of the owner who
 * started the run — same path, same owner-only rule, recorded as "Passed the automatic check". `renderId` is the sample
 * that was checked; a newer one is refused.
 */
export async function approveSample(me: Member, projectId: string, automatic?: { summary: string; renderId?: string | null }): Promise<Ok | Fail> {
  if (me.role !== "owner") return no("Only the owner can approve this. Waiting for the owner.");
  const sample = (await synced(await latestRender(projectId, "sample"))).render;
  if (!sample || sample.status === "building") return no("Build the 2-minute sample first.");
  if (automatic?.renderId && sample.id !== automatic.renderId) return no("A newer sample was built after this one was checked. Check it again.");
  if (sample.status === "approved") return no("This sample is already approved.");
  if (sample.status !== "ready") return no("Build the sample again first.");
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 5, "approve", me.role);
  if (!check.ok) return check;
  const lines = sampleSummary(sample);
  const db = studioDb();
  const ins = await db
    .from("approvals")
    .insert({ project_id: projectId, stop_no: 2, decision: "approved", summary_lines: lines, comment: automatic ? `${automatic.summary.replace(/\.$/, "")}. ${AUTO_PASSED}` : null, decided_by: me.id });
  if (ins.error) throw new Error("approval not saved");
  await patchRender(sample.id, {
    status: "approved",
    approved_by: me.id,
    approved_at: new Date().toISOString(),
    change_comment: null,
    // What the owner saw: later rebuilds count their changes against this, not against the last build.
    sound: { ...((sample.sound as Record<string, unknown>) ?? {}), approved_hashes: sample.scene_hashes ?? {} },
  });
  const actor = actorOf(me);
  if (automatic) {
    await setStep(projectId, 5, "done", `${AUTO_PASSED} (automatic video started by ${actor.name}).\n${lines.join("\n")}`, {
      actor,
      activity: `${actor.name}'s automatic video: the 2-minute sample ${AUTO_PASSED.charAt(0).toLowerCase()}${AUTO_PASSED.slice(1)} (${automatic.summary.replace(/\.$/, "")}).`,
    });
    return { ok: true, data: undefined, message: `Sample approved. ${AUTO_PASSED}.` };
  }
  await setStep(projectId, 5, "done", `Approved by ${actor.name}.\n${lines.join("\n")}`, { actor, activity: activityText(actor.name, 5, "approve") });
  return { ok: true, data: undefined, message: "Sample approved. You can build the full video now." };
}

/** Owner only. Sends the sample back with a comment; editors fix scenes and build the sample again. */
export async function askSampleChanges(me: Member, projectId: string, comment: string): Promise<Ok | Fail> {
  if (me.role !== "owner") return no("Only the owner can approve this. Waiting for the owner.");
  const note = (comment ?? "").trim().slice(0, 1000);
  if (!note) return no("Type what should change.");
  const sample = (await synced(await latestRender(projectId, "sample"))).render;
  if (!sample || sample.status !== "ready") return no("There is no sample waiting for you.");
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 5, "changes", me.role, note);
  if (!check.ok) return check;
  const db = studioDb();
  const ins = await db.from("approvals").insert({ project_id: projectId, stop_no: 2, decision: "changes", summary_lines: sampleSummary(sample), comment: note, decided_by: me.id });
  if (ins.error) throw new Error("approval not saved");
  await patchRender(sample.id, { status: "changes_asked", change_comment: note });
  const actor = actorOf(me);
  await setStep(projectId, 5, "todo", `Changes asked: ${note}`, { actor, activity: activityText(actor.name, 5, "changes", note) });
  return { ok: true, data: undefined, message: "Sent back with your comment." };
}

/** Editors: "Send to owner" — the sample shows in the owner's "Needs you". */
export async function sendSample(me: Member, projectId: string): Promise<Ok | Fail> {
  const sample = (await synced(await latestRender(projectId, "sample"))).render;
  if (!sample || sample.status !== "ready") return no("Build the 2-minute sample first.");
  const steps = await getSteps(projectId);
  const actor = actorOf(me);
  const s5 = steps.find((s) => s.step_no === 5);
  if (s5?.state === "needs_owner") {
    await addActivity(projectId, me.id, activityText(actor.name, 5, "send"));
    return { ok: true, data: undefined, message: "Sent to the owner." };
  }
  const check = checkAction(steps, 5, "send", me.role);
  if (!check.ok) return check;
  await setStep(projectId, 5, "needs_owner", sampleSummary(sample).join("\n"), { actor, activity: activityText(actor.name, 5, "send") });
  return { ok: true, data: undefined, message: "Sent to the owner." };
}

// ---------------------------------------------------------------- auto video (Phase A5)

export type AutoRenderState =
  | { state: "building"; renderId: string; jobId: string | null }
  | { state: "failed"; renderId: string | null; message: string }
  | { state: "ready"; render: RenderRow; missingMedia: MissingMedia[]; minSeconds: number };

function missingFrom(v: unknown): MissingMedia[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object")
    .map((m) => ({ idx: Number(m.idx) || 0, t0: Number(m.t0) || 0, need: typeof m.need === "string" ? m.need : "photo" }))
    .filter((m) => m.idx > 0)
    .slice(0, 400);
}

/**
 * "Build 2-minute sample" / "Build full video" for an automatic run, on behalf of the owner who started it (the same
 * paths and rules as the Build tab). A build of that kind already going is used as it is (no second build).
 */
export async function autoStartRender(me: Member, projectId: string, kind: RenderKind): Promise<Ok<{ renderId: string; jobId: string | null }> | Fail> {
  const cur = (await synced(await latestRender(projectId, kind))).render;
  if (cur?.status === "building") return { ok: true, data: { renderId: cur.id, jobId: cur.job_id } };
  const r = kind === "sample" ? await startSample(me, projectId) : await startFull(me, projectId);
  return r.ok ? { ok: true, data: r.data } : r;
}

/**
 * Where an automatic run's build is (`renderId`, else the latest of that kind). A lost worker callback is caught up
 * here: the render is stored from its finished job (as the Build tab does), and the build's step is moved on as the
 * callback would have (step 5 to "Waiting for owner", step 6 to done).
 */
export async function autoRenderState(projectId: string, kind: RenderKind, renderId: string | null): Promise<AutoRenderState> {
  const row = renderId ? await getRender(renderId) : await latestRender(projectId, kind);
  if (!row || row.project_id !== projectId || row.kind !== kind) return { state: "failed", renderId, message: kind === "sample" ? "The sample is gone" : "The full video is gone" };
  const { render, job } = await synced(row);
  if (!render) return { state: "failed", renderId, message: "The build is gone" };
  if (render.status === "building") return { state: "building", renderId: render.id, jobId: render.job_id };
  if (render.status === "failed") {
    const scene = render.failed_scene ? failedSceneText(render.failed_scene, "").what : null;
    return { state: "failed", renderId: render.id, message: (scene ?? job?.error_what ?? "The video could not be built").replace(/\.$/, "") };
  }
  if (render.status === "superseded") return { state: "failed", renderId: render.id, message: "A newer build replaced this one" };
  if (render.status === "changes_asked") return { state: "failed", renderId: render.id, message: `The owner asked for changes: ${render.change_comment ?? ""}`.trim() };
  if (job && job.status === "done" && job.step_no) {
    const step = (await getSteps(projectId)).find((s) => s.step_no === job.step_no);
    if (step?.state === "running") await setStep(projectId, job.step_no, kind === "sample" ? "needs_owner" : "done", null, { actor: null }).catch(() => null);
  }
  const project = await getProject(projectId);
  const channel = project ? await getChannelById(project.channel_id) : null;
  const minSeconds = project?.is_test ? 0 : Number(channel?.min_length_seconds ?? 0) || 0;
  return { state: "ready", render, missingMedia: missingFrom(render.sound.missing_media), minSeconds };
}

// ---------------------------------------------------------------- links

/**
 * 1-hour links to a render's video (only while the file exists): `url` for playing it, and `downloadUrl` that makes the
 * browser save it as "<title>.mp4" (a plain `<a download>` is ignored on a link to another site, so the file name and
 * the save come from the storage link itself).
 */
export async function renderVideoUrl(projectId: string, renderId: string): Promise<{ url: string; downloadUrl: string } | null> {
  const r = await getRender(renderId);
  if (!r || r.project_id !== projectId || !r.video_path || !isStudioPath(r.video_path)) return null;
  const url = await signedUrlFor(r.video_path);
  if (!url) return null;
  const project = await getProject(projectId);
  const name = downloadName(project?.title ?? "", r.kind);
  const downloadUrl = (await signedUrlFor(r.video_path, name)) ?? url;
  return { url, downloadUrl };
}

// ---------------------------------------------------------------- sound settings and music

export async function saveSound(me: Member, projectId: string, s: SoundSettings): Promise<Ok | Fail> {
  const project = await getProject(projectId);
  if (!project) return no("That video is not here.");
  if (project.archived_at) return no("This video is archived. Restore it first.");
  const before = await soundOf(projectId);
  const { error } = await studioDb()
    .from("projects")
    .update({
      sfx_enabled: s.sfxEnabled,
      sfx_level_db: s.sfxLevelDb,
      music_enabled: s.musicEnabled,
      music_under_voice_db: s.musicUnderDb,
      music_fade_in: s.fadeIn,
      music_fade_out: s.fadeOut,
      music_loop: s.loop,
      updated_at: new Date().toISOString(),
    })
    .eq("id", projectId);
  if (error) throw new Error("sound not saved");
  if (before.musicEnabled !== s.musicEnabled) await addActivity(projectId, me.id, `${me.display_name || me.email} turned background music ${s.musicEnabled ? "on" : "off"}.`);
  return { ok: true, data: undefined, message: "Sound settings saved. They are used at the next build." };
}

/** An uploaded track (already in storage): rights tick + credit required, then the worker reads its length and loudness. */
export async function addMusicUpload(
  me: Member,
  projectId: string,
  input: { path: string; bytes: number; fileName: string; rights: boolean; meta: MusicMeta },
): Promise<Ok<{ trackId: string; jobId: string }> | Fail> {
  const project = await getProject(projectId);
  if (!project || project.archived_at) return no("That video is not here, or it is archived.");
  const problem = musicUploadProblem(input.fileName, input.bytes, input.rights, input.meta);
  if (problem) return no(problem);
  const ext = input.fileName.split(".").pop()!.toLowerCase();
  if (!new RegExp(`^projects/${projectId}/music_upload/[0-9a-f-]{36}\\.${ext}$`).test(input.path)) return no("Upload the file again.");
  const db = studioDb();
  await registerFile({ path: input.path, kind: "music_upload", retention: "working", projectId, bytes: input.bytes, contentType: ext === "wav" ? "audio/wav" : ext === "m4a" ? "audio/mp4" : "audio/mpeg", userId: me.id });
  const meta = { title: input.meta.title.trim(), artist: input.meta.artist.trim(), licence: input.meta.licence.trim(), credit: input.meta.credit.trim() };
  const { data: asset, error: ae } = await db
    .from("assets")
    .insert({ project_id: projectId, kind: "music", source: "upload", title: meta.title, author: meta.artist, licence: meta.licence.slice(0, 80), credit_line: meta.credit, path: input.path, gate: "not_checked", fetch_state: "fetching", created_by: me.id })
    .select("id")
    .single();
  if (ae || !asset) throw new Error("asset not saved");
  const now = new Date().toISOString();
  const { data: track, error } = await db
    .from("music_tracks")
    .insert({
      project_id: projectId,
      asset_id: (asset as { id: string }).id,
      source: "upload",
      title: meta.title,
      artist: meta.artist,
      licence_note: meta.licence,
      credit_line: meta.credit,
      rights_confirmed_by: me.id,
      rights_confirmed_at: now,
      state: "checking",
      created_by: me.id,
    })
    .select("id")
    .single();
  if (error || !track) throw new Error("track not saved");
  const trackId = (track as { id: string }).id;
  const r = await startJob({ type: "music.ingest", projectId, title: "Checking the music track", input: { track_id: trackId, ext }, files: { track: input.path }, actor: actorOf(me) });
  if (!r.ok) {
    await db.from("music_tracks").update({ state: "failed" }).eq("id", trackId);
    return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  }
  await db.from("music_tracks").update({ job_id: r.jobId }).eq("id", trackId);
  await db.from("projects").update({ music_track_id: trackId, music_enabled: true }).eq("id", projectId);
  await addActivity(projectId, me.id, `${me.display_name || me.email} uploaded the music track “${meta.title}” (rights confirmed).`);
  return { ok: true, data: { trackId, jobId: r.jobId }, message: "Checking the track." };
}

export async function musicQuote(seconds: number): Promise<{ inr: number; usd: number }> {
  const [usd, settings] = await Promise.all([priceUsdPerMinute(), getSettings()]);
  return musicCostInr(seconds, usd, settings.usd_inr_rate);
}

/** "Make a track" with ElevenLabs Music (paid, rule 4): content check, cost reserved on the paid meter before it runs. */
export async function makeMusicTrack(me: Member, projectId: string, promptIn: string, secondsIn: number): Promise<Ok<{ trackId: string; jobId: string }> | Fail> {
  const project = await getProject(projectId);
  if (!project || project.archived_at) return no("That video is not here, or it is archived.");
  const prompt = (promptIn ?? "").trim().slice(0, 1000);
  if (prompt.length < 3) return no("Describe the music in a few words.");
  const seconds = Math.min(MUSIC_SECONDS.max, Math.max(MUSIC_SECONDS.min, Math.round(Number(secondsIn) || MUSIC_SECONDS.default)));
  if (!(await elevenConnected())) return no(NOT_CONNECTED_MESSAGE);
  const guard = await guardContent({ projectId, memberId: me.id, fields: [{ where: "music prompt", text: prompt, ai: true }], products: [] });
  if (!guard.ok) return no(guard.error);
  const cost = await musicQuote(seconds);
  const db = studioDb();
  const { data: track, error } = await db
    .from("music_tracks")
    .insert({ project_id: projectId, source: "ai", provider: "elevenlabs", title: prompt.slice(0, 80), licence_note: "Made with ElevenLabs Music (paid plan)", credit_line: "Music made with ElevenLabs Music", prompt, state: "checking", cost_inr: cost.inr, created_by: me.id })
    .select("id")
    .single();
  if (error || !track) throw new Error("track not saved");
  const trackId = (track as { id: string }).id;
  const usdPerMinute = await priceUsdPerMinute();
  const r = await startJob({
    type: "music.generate",
    projectId,
    title: "Making a music track",
    input: { track_id: trackId, prompt, seconds, price_usd_per_minute: usdPerMinute },
    keys: ["elevenlabs_api_key"],
    spend: { meter: "paid", provider: "elevenlabs", action: "elevenlabs.music", amountInr: cost.inr, amountUsd: cost.usd },
    actor: actorOf(me),
  });
  if (!r.ok) {
    await db.from("music_tracks").delete().eq("id", trackId);
    return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  }
  await db.from("music_tracks").update({ job_id: r.jobId }).eq("id", trackId);
  await db.from("projects").update({ music_track_id: trackId, music_enabled: true }).eq("id", projectId);
  return { ok: true, data: { trackId, jobId: r.jobId }, message: "Making the track." };
}

export async function removeMusicTrack(me: Member, projectId: string): Promise<Ok | Fail> {
  const project = await getProject(projectId);
  if (!project || project.archived_at) return no("That video is not here, or it is archived.");
  await studioDb().from("projects").update({ music_track_id: null, music_enabled: false }).eq("id", projectId);
  await addActivity(projectId, me.id, `${me.display_name || me.email} removed the background music.`);
  return { ok: true, data: undefined, message: "Music removed. The track's credit stays in the records." };
}

export async function musicTrackUrl(projectId: string): Promise<string | null> {
  const s = await soundOf(projectId);
  const t = await trackOf(s.musicTrackId);
  return t?.path ? signedUrlFor(t.path) : null;
}

/** Music credit for the project credits list (the description). */
export async function musicCredit(projectId: string): Promise<{ assetId: string; title: string; creditLine: string; licence: string } | null> {
  const s = await soundOf(projectId);
  if (!s.musicEnabled) return null;
  const t = await trackOf(s.musicTrackId);
  if (!t || t.state === "failed") return null;
  return { assetId: t.asset_id ?? t.id, title: t.title || "Background music", creditLine: t.credit_line, licence: t.licence_note };
}

// ---------------------------------------------------------------- the Check tab (step 7)

export type SheetFrame = FrameMeta & { url: string | null; words: string; sceneId: string | null };

export type CheckView = {
  render: RenderRow | null;
  frames: SheetFrame[];
  more: SheetFrame[];
  morePages: number;
  moreJob: JobView | null;
  ticks: TickRow[];
  problems: string[];
  step7: Step | null;
  videoExpiresAt: string | null;
};

async function framesWithUrls(frames: FrameMeta[], words: { w: string; s: number; e: number }[], sceneIds: Map<number, string>): Promise<SheetFrame[]> {
  return Promise.all(
    frames.map(async (f) => ({
      ...f,
      url: f.path && isStudioPath(f.path) ? await signedUrlFor(f.path) : null,
      words: wordsAt(words, f.t),
      sceneId: f.scene_id ?? sceneIds.get(f.scene_idx) ?? null,
    })),
  );
}

async function ticksOf(renderId: string): Promise<TickRow[]> {
  const { data } = await studioDb().from("qc_ticks").select("key, ticked_by, ticked_at, override_reason").eq("render_id", renderId);
  return (data ?? []) as TickRow[];
}

/** The full video the Check tab looks at: the latest one that finished. */
async function checkedRender(projectId: string): Promise<RenderRow | null> {
  const { data } = await studioDb().from("renders").select(RENDER_COLUMNS).eq("project_id", projectId).eq("kind", "full").eq("status", "ready").order("created_at", { ascending: false }).limit(1);
  const row = ((data ?? []) as RenderRow[])[0];
  return row ? normalise(row) : null;
}

export async function checkView(projectId: string): Promise<CheckView | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const [render, steps, align, plan] = await Promise.all([checkedRender(projectId), getSteps(projectId), getAlignment(projectId), getPlan(projectId)]);
  const step7 = steps.find((s) => s.step_no === 7) ?? null;
  if (!render) return { render: null, frames: [], more: [], morePages: 0, moreJob: null, ticks: [], problems: [], step7, videoExpiresAt: null };
  const words = align ? effectiveSentences(align.sentences, align.overrides).flatMap((s) => (s.words ?? []).map(([w, a, b]) => ({ w, s: Number(a), e: Number(b) }))) : [];
  const scenes = plan ? await listScenes(plan.id) : [];
  const ids = new Map(scenes.map((s) => [s.idx, s.id]));
  const ticks = await ticksOf(render.id);
  const { data: mf } = render.video_path ? await studioDb().from("media_files").select("expires_at").eq("path", render.video_path).maybeSingle() : { data: null };
  let moreJob: JobView | null = null;
  const pending = render.sound && typeof render.sound.more_job === "string" ? (render.sound.more_job as string) : null;
  if (pending) {
    const j = await loadJob(pending).catch(() => null);
    if (j && j.status === "done") await onContactSheetComplete(j, (j.result ?? {}) as Record<string, unknown>).catch(() => null);
    moreJob = j && isActive(j.status) ? toView(j) : null;
  }
  const fresh = pending ? ((await getRender(render.id)) ?? render) : render;
  const sceneCount = scenes.length;
  return {
    render: fresh,
    frames: await framesWithUrls(fresh.frames, words, ids),
    more: await framesWithUrls(fresh.more_frames, words, ids),
    morePages: Math.ceil(sceneCount / 16),
    moreJob,
    ticks,
    problems: qcProblems(fresh.auto_checks, ticks),
    step7,
    videoExpiresAt: (mf as { expires_at: string | null } | null)?.expires_at ?? null,
  };
}

/** Manual tick (any member). */
export async function setTick(me: Member, projectId: string, renderId: string, key: string, on: boolean): Promise<Ok | Fail> {
  if (!isManualKey(key)) return no("That tick is not here.");
  const r = await getRender(renderId);
  if (!r || r.project_id !== projectId || r.kind !== "full") return no("That video is not here.");
  const db = studioDb();
  if (on) await db.from("qc_ticks").upsert({ render_id: renderId, key, ticked_by: me.id, ticked_at: new Date().toISOString(), override_reason: null }, { onConflict: "render_id,key" });
  else await db.from("qc_ticks").delete().eq("render_id", renderId).eq("key", key);
  return { ok: true, data: undefined };
}

/** Owner only (A9.8): accept a red automatic check with a written reason. */
export async function overrideCheck(me: Member, projectId: string, renderId: string, key: string, reasonIn: string): Promise<Ok | Fail> {
  if (me.role !== "owner") return no("Only the owner can override a check.");
  const reason = (reasonIn ?? "").trim().slice(0, 500);
  if (reason.length < 3) return no("Type a short reason for accepting this.");
  const r = await getRender(renderId);
  if (!r || r.project_id !== projectId || r.kind !== "full") return no("That video is not here.");
  const check = r.auto_checks.find((c) => c.key === key);
  if (!check || check.ok) return no("That check is already OK.");
  await studioDb().from("qc_ticks").upsert({ render_id: renderId, key: `override_${key}`.slice(0, 40), ticked_by: me.id, ticked_at: new Date().toISOString(), override_reason: reason }, { onConflict: "render_id,key" });
  await addActivity(projectId, me.id, `${me.display_name || me.email} accepted the red check “${key}”: ${reason}`);
  return { ok: true, data: undefined, message: "Check accepted with your reason." };
}

/**
 * "Mark quality check done" — all automatic checks green or overridden, all manual ticks. Ticks step 7.
 * `automatic` (auto video, Phase A5): the run's automatic check passed the full video for the owner who started the
 * run. It records the person's ticks as "Passed the automatic check" (never an override: a red automatic check still
 * blocks), then goes through the same rules. `renderId` is the video that was checked; a newer one is refused.
 */
export async function markQcDone(me: Member, projectId: string, automatic?: { summary: string; renderId?: string | null }): Promise<Ok | Fail> {
  const render = await checkedRender(projectId);
  if (!render) return no("Build the full video first.");
  if (automatic) {
    if (me.role !== "owner") return no("Only the owner's automatic video can pass the quality check by itself.");
    if (automatic.renderId && render.id !== automatic.renderId) return no("A newer full video was built after this one was checked. Check it again.");
    // Nothing is ticked unless the rest would pass: the steps before are finished and no automatic check is red.
    const before = checkAction(await getSteps(projectId), 7, "done", me.role);
    if (!before.ok) return before;
    const at = new Date().toISOString();
    const allTicked: TickRow[] = [...(await ticksOf(render.id)), ...MANUAL_TICKS.map((m) => ({ key: m.key, ticked_by: me.id, ticked_at: at, override_reason: AUTO_PASSED }))];
    const red = qcProblems(render.auto_checks, allTicked);
    if (red.length) return no(red.join(" "));
    await studioDb()
      .from("qc_ticks")
      .upsert(
        MANUAL_TICKS.map((m) => ({ render_id: render.id, key: m.key, ticked_by: me.id, ticked_at: at, override_reason: AUTO_PASSED })),
        { onConflict: "render_id,key" },
      );
  }
  const ticks = await ticksOf(render.id);
  const problems = qcProblems(render.auto_checks, ticks);
  if (problems.length) return no(problems.join(" "));
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 7, "done", me.role);
  if (!check.ok) return check;
  const actor = actorOf(me);
  const summary = render.auto_checks.map((c) => `${c.ok ? "OK" : "Accepted"} — ${c.line}`).join("\n");
  if (automatic) {
    await setStep(projectId, 7, "done", `${AUTO_PASSED} (automatic video started by ${actor.name}).\n${summary}`, {
      actor,
      activity: `${actor.name}'s automatic video: the full video ${AUTO_PASSED.charAt(0).toLowerCase()}${AUTO_PASSED.slice(1)} (${automatic.summary.replace(/\.$/, "")}).`,
    });
    return { ok: true, data: undefined, message: `Quality check done. ${AUTO_PASSED}.` };
  }
  await setStep(projectId, 7, "done", summary, { actor, activity: activityText(actor.name, 7, "done") });
  return { ok: true, data: undefined, message: "Quality check done." };
}

/** "More frames": one late frame per scene from the finished video, 16 at a time (free, worker time only). */
export async function startMoreFrames(me: Member, projectId: string, page: number): Promise<Ok<{ jobId: string }> | Fail> {
  const render = await checkedRender(projectId);
  if (!render || !render.video_path) return no("Build the full video first.");
  if ((await goneSet([render.video_path])).size) return no("The video was deleted by the 10-day cleanup. Build it again.");
  const p = await prepare(projectId, "full");
  if (!("plan" in p)) return p;
  const pages = Math.ceil((p.data.scenes as unknown[]).length / 16);
  const pg = Math.max(0, Math.min(pages - 1, Math.floor(Number(page) || 0)));
  const r = await startJob({
    type: "render.contact_sheet",
    projectId,
    title: `More frames — page ${pg + 1} of ${pages}`,
    input: { render_id: render.id, scenes: p.data.scenes, chapters: p.data.chapters, duration: p.data.duration, channel_name: p.data.channel_name, page: pg },
    files: { video: render.video_path },
    actor: actorOf(me),
  });
  if (!r.ok) return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  await patchRender(render.id, { sound: { ...render.sound, more_job: r.jobId } });
  return { ok: true, data: { jobId: r.jobId } };
}

// ---------------------------------------------------------------- worker callbacks

function framesFrom(v: unknown): FrameMeta[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
    .map((f) => ({
      t: Number(f.t) || 0,
      scene_id: typeof f.scene_id === "string" ? f.scene_id : null,
      scene_idx: Number(f.scene_idx) || 0,
      chapter_no: Number(f.chapter_no) || undefined,
      chapter_label: typeof f.chapter_label === "string" ? f.chapter_label.slice(0, 120) : undefined,
      path: typeof f.path === "string" && isStudioPath(f.path) ? f.path : undefined,
      blank: f.blank === true,
    }))
    .slice(0, 400);
}

function checksFrom(v: unknown): AutoCheck[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object" && typeof c.key === "string")
    .map((c) => ({ ...c, key: String(c.key).slice(0, 30), ok: c.ok === true, line: String(c.line ?? "").slice(0, 400) }))
    .slice(0, 30);
}

async function spellingFor(projectId: string, input: Record<string, unknown>): Promise<AutoCheck> {
  const project = await getProject(projectId);
  const channel = project ? await getChannelById(project.channel_id) : null;
  const scenes = Array.isArray(input.scenes) ? (input.scenes as { idx: number; spec: Record<string, unknown> }[]) : [];
  const tEnd = Number(input.t_end) || 0;
  const isWord = await loadSpeller();
  return spellingCheck(
    scenes
      .filter((s) => !tEnd || Number((s as { t0?: number }).t0 ?? 0) < tEnd)
      .map((s) => ({ idx: s.idx, words: spellingProblems(onScreenTexts(s.spec ?? {}), project?.script_text ?? "", channel?.brand_terms ?? [], isWord) })),
  );
}

export async function onRenderComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const input = (job.input ?? {}) as Record<string, unknown>;
  const renderId = typeof input.render_id === "string" ? input.render_id : null;
  if (!renderId || !job.project_id) return;
  const render = await getRender(renderId);
  if (!render || render.project_id !== job.project_id) return;

  if (job.type === "render.contact_sheet") return onContactSheetComplete(job, result);

  if (job.type === "render.full" && input.part && typeof result.part_path === "string") {
    const no_ = Number((input.part as { no?: number }).no) || 1;
    const parts = render.parts.map((p) => (p.no === no_ ? { ...p, path: result.part_path as string, done: true } : p));
    await patchRender(render.id, { parts });
    if (parts.length === 2 && parts.every((p) => p.done && p.path) && render.status === "building") {
      const files = { ...((input._files ?? {}) as Record<string, string>), part1: parts[0]!.path!, part2: parts[1]!.path! };
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) if (!k.startsWith("_") && k !== "part") data[k] = v;
      const r = await startJob({
        type: "render.join",
        projectId: job.project_id,
        stepNo: 6,
        title: "Joining the two halves",
        input: { ...data, parts: ["part1", "part2"] },
        files,
        actor: job.created_by ? { id: job.created_by, name: "Worker" } : null,
      });
      if (r.ok) await patchRender(render.id, { job_id: r.jobId });
      else await patchRender(render.id, { status: "failed" });
    }
    return;
  }

  if (render.status !== "building") return;
  if (job.type === "render.remix") return onRemixComplete(job, render, result);
  const checks = checksFrom(result.auto_checks);
  if (!checks.some((c) => c.key === "spelling")) checks.push(await spellingFor(job.project_id, { ...input, t_end: render.kind === "sample" ? result.t_end : 0 }));
  await patchRender(render.id, {
    status: "ready",
    t_end: num(result.t_end),
    video_path: typeof result.video_path === "string" && isStudioPath(result.video_path) ? result.video_path : null,
    sheet_path: typeof result.sheet_path === "string" && isStudioPath(result.sheet_path) ? result.sheet_path : null,
    duration_video: num(result.duration_video),
    duration_audio: num(result.duration_audio),
    lufs: num(result.lufs),
    true_peak_db: num(result.true_peak_db),
    bytes: num(result.bytes),
    auto_checks: checks,
    frames: framesFrom(result.frames),
    scenes_drawn: num(result.scenes_drawn),
    scenes_reused: num(result.scenes_reused),
    failed_scene: null,
    scene_hashes: { ...render.scene_hashes, ...hashesFrom(result.scene_hashes) },
  });
  await saveThumbs(job.project_id, result.thumbs);
  await afterRebuild(render);
  if (render.kind === "full") {
    // A new full video needs its own quality check: step 7 starts again.
    const steps = await getSteps(job.project_id);
    if (steps.find((s) => s.step_no === 7)?.state === "done") await setStep(job.project_id, 7, "todo", null, { activity: "A new full video was built — check it again." }).catch(() => null);
  }
}

/**
 * Phase 12 — a sound-only rebuild: the picture is the earlier build's, bit for bit, so its frames, contact sheet and
 * scene hashes carry over; only the sound numbers and checks are new.
 */
async function onRemixComplete(job: JobRow, render: RenderRow, result: Record<string, unknown>): Promise<void> {
  const input = (job.input ?? {}) as Record<string, unknown>;
  const from = typeof input.from_render_id === "string" ? await getRender(input.from_render_id) : null;
  const same = from && from.project_id === render.project_id ? from : null;
  const checks = checksFrom(result.auto_checks);
  if (!checks.some((c) => c.key === "spelling")) checks.push(await spellingFor(render.project_id, { ...input, t_end: render.kind === "sample" ? render.t_end : 0 }));
  await patchRender(render.id, {
    status: "ready",
    video_path: typeof result.video_path === "string" && isStudioPath(result.video_path) ? result.video_path : null,
    sheet_path: same?.sheet_path ?? null,
    t_end: same?.t_end ?? render.t_end,
    duration_video: num(result.duration_video),
    duration_audio: num(result.duration_audio),
    lufs: num(result.lufs),
    true_peak_db: num(result.true_peak_db),
    bytes: num(result.bytes),
    auto_checks: checks,
    frames: same?.frames ?? [],
    more_frames: same?.more_frames ?? [],
    scenes_drawn: 0,
    scenes_reused: num(result.scenes_reused),
    failed_scene: null,
    scene_hashes: { ...(same?.scene_hashes ?? {}), ...render.scene_hashes },
  });
  await afterRebuild(render);
  if (render.kind === "full") {
    const steps = await getSteps(render.project_id);
    if (steps.find((s) => s.step_no === 7)?.state === "done") await setStep(render.project_id, 7, "todo", null, { activity: "The sound was changed — check the full video again." }).catch(() => null);
  }
}

/**
 * Phase 12 — after an editor rebuild ("Rebuild changes"): small edits keep the owner's approval of the sample
 * (`sound.carry_approval`, set when the rebuild started), and the earlier build's video file is deleted at once
 * (rule 6 — nothing kept that is not needed).
 */
async function afterRebuild(render: RenderRow): Promise<void> {
  const fresh = await getRender(render.id);
  if (!fresh) return;
  const sound = fresh.sound as Record<string, unknown>;
  if (sound.carry_approval && typeof sound.carry_approval === "object") {
    const c = sound.carry_approval as { by?: unknown; at?: unknown; hashes?: unknown };
    const hashes = c.hashes && typeof c.hashes === "object" && !Array.isArray(c.hashes) ? (c.hashes as Record<string, string>) : null;
    await patchRender(render.id, {
      status: "approved",
      approved_by: typeof c.by === "string" ? c.by : null,
      approved_at: typeof c.at === "string" ? c.at : new Date().toISOString(),
      // The owner's approved hashes travel unchanged; the new build's own hashes never replace them.
      ...(hashes ? { sound: { ...sound, approved_hashes: hashes } } : {}),
    });
  }
  const prev = typeof sound.replaces === "string" ? await getRender(sound.replaces) : null;
  if (prev && prev.project_id === render.project_id && prev.id !== render.id && prev.video_path) {
    try {
      await studioDb().bucket().remove([prev.video_path]);
      await studioDb().from("media_files").update({ deleted_at: new Date().toISOString() }).eq("path", prev.video_path);
      await patchRender(prev.id, { video_path: null });
    } catch {
      // The hourly cleaner removes it at 24 hours anyway.
    }
  }
}

async function onContactSheetComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const input = (job.input ?? {}) as Record<string, unknown>;
  const render = typeof input.render_id === "string" ? await getRender(input.render_id) : null;
  if (!render || render.project_id !== job.project_id) return;
  const got = framesFrom(result.frames);
  const keep = render.more_frames.filter((f) => !got.some((g) => g.scene_idx === f.scene_idx));
  const sound = { ...render.sound };
  if (sound.more_job === job.id) delete sound.more_job;
  await patchRender(render.id, { more_frames: [...keep, ...got].sort((a, b) => a.t - b.t), sound });
}

/** Progress with `detail.failed_scene`: the scene a build stopped at (shown in the failure text). */
export async function onRenderProgress(job: JobRow, detail: Record<string, unknown>): Promise<void> {
  const input = (job.input ?? {}) as Record<string, unknown>;
  const idx = Number(detail.failed_scene);
  if (typeof input.render_id !== "string" || !Number.isInteger(idx) || idx < 1) return;
  const render = await getRender(input.render_id);
  if (!render || render.project_id !== job.project_id) return;
  await patchRender(render.id, { failed_scene: idx });
}

export async function onMusicComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const input = (job.input ?? {}) as Record<string, unknown>;
  const trackId = typeof input.track_id === "string" ? input.track_id : null;
  if (!trackId || !job.project_id) return;
  const { data } = await studioDb().from("music_tracks").select(TRACK_COLUMNS).eq("id", trackId).maybeSingle();
  const track = data as MusicTrackRow | null;
  if (!track || track.project_id !== job.project_id || track.state === "ready") return;
  const patch: Record<string, unknown> = { state: "ready", duration_seconds: num(result.duration_seconds), lufs: num(result.lufs) };
  if (job.type === "music.generate" && typeof result.path === "string" && isStudioPath(result.path) && !track.asset_id) {
    const { data: asset } = await studioDb()
      .from("assets")
      .insert({ project_id: job.project_id, kind: "music", source: "ai", title: track.title, author: "ElevenLabs Music", licence: "ElevenLabs Music", credit_line: track.credit_line, path: result.path, gate: "not_checked", fetch_state: "ready", job_id: job.id, created_by: job.created_by })
      .select("id")
      .single();
    if (asset) patch.asset_id = (asset as { id: string }).id;
  }
  if (track.asset_id) await studioDb().from("assets").update({ fetch_state: "ready", duration_seconds: num(result.duration_seconds) }).eq("id", track.asset_id);
  await studioDb().from("music_tracks").update(patch).eq("id", trackId);
  // Phase 11: AI-made music marks the video as using AI (altered-content flag for the upload).
  if (job.type === "music.generate") await markUsesAi(job.project_id);
}

// ---------------------------------------------------------------- Phase 12: the timeline editor's builds

export type EditorRenderInfo = {
  /** The video the editor plays (the newest build whose file is still there). */
  video: { renderId: string; kind: RenderKind; url: string; downloadUrl: string; expiresAt: string | null; tEnd: number | null; approved: boolean } | null;
  /** A build existed but its file was deleted by the 10-day cleanup. */
  expired: boolean;
  building: { renderId: string; kind: RenderKind; remix: boolean; job: JobView | null } | null;
  failure: { what: string; try: string } | null;
  /** The build the editor compares with: its hashes (scene pictures and "_sound") and, for a sample, where it ends. */
  base: { renderId: string; kind: RenderKind; hashes: Record<string, string>; tEnd: number | null; approved: boolean } | null;
  /** Each scene's slot files (part of its picture hash) and the music track id (part of the sound hash). */
  slots: Record<string, SlotKeys>;
  trackId: string | null;
  /** Worked out on the server too (the browser works it out again after every edit). */
  changed: string[];
  soundChanged: boolean;
  rebuild: { mode: "none" | "remix" | "redraw"; big: boolean; kind: RenderKind | null; blocked: string | null };
  /** Scene numbers still waiting for a photo, recording or AI picture. */
  missing: number[];
  peaks: { voiceUrl: string | null; voiceInline: number[] | null; musicUrl: string | null };
  music: { on: boolean; title: string | null; fadeIn: number; fadeOut: number; underDb: number; duration: number | null };
};

async function recentRenders(projectId: string): Promise<RenderRow[]> {
  const { data } = await studioDb().from("renders").select(RENDER_COLUMNS).eq("project_id", projectId).order("created_at", { ascending: false }).limit(12);
  return ((data ?? []) as RenderRow[]).map(normalise);
}

/** The build the editor compares with: the newest finished one (ready, approved or replaced) of either kind. */
function baseOf(rows: RenderRow[]): RenderRow | null {
  return rows.find((r) => r.status === "ready" || r.status === "approved" || (r.status === "superseded" && Boolean(r.video_path))) ?? null;
}

/**
 * The scene hashes of the sample as the OWNER approved it (STOP 2). Kept in `sound.approved_hashes` and carried
 * unchanged through small rebuilds, so "more than 1 in 10 scenes changed" is always counted since the owner's
 * approval — never since the last small rebuild (many small rebuilds cannot add up to a big change unseen).
 * A sample approved before this was kept falls back to its own hashes.
 */
export function approvedHashesOf(r: Pick<RenderRow, "status" | "sound" | "scene_hashes"> | null | undefined): Record<string, string> | null {
  if (!r || r.status !== "approved") return null;
  const kept = (r.sound as Record<string, unknown> | null)?.approved_hashes;
  if (kept && typeof kept === "object" && !Array.isArray(kept)) return kept as Record<string, string>;
  return r.scene_hashes ?? {};
}

/** Scenes changed since the owner approved the sample (inside the sample's length), and whether that is over 1 in 10. */
export function changeSinceApproval(sample: RenderRow | null | undefined, current: { id: string; t0: number; hash: string }[]): { changed: string[]; big: boolean } | null {
  const hashes = approvedHashesOf(sample);
  if (!sample || !hashes || !Object.keys(hashes).length) return null;
  const tEnd = sample.t_end ?? null;
  const changed = changedScenes(hashes, current, tEnd);
  const inRange = tEnd ? current.filter((c) => c.t0 < tEnd - 0.01).length : current.length;
  return { changed, big: rebuildMode(changed.length, inRange, false).big };
}

function approvedSampleOf(rows: RenderRow[]): RenderRow | null {
  return rows.find((r) => r.kind === "sample" && r.status === "approved") ?? null;
}

export const TOO_MANY_CHANGED = "More than 1 in 10 scenes changed — build a new 2-minute sample for the owner.";

async function peaksUrl(path: unknown): Promise<string | null> {
  return typeof path === "string" && path ? await signedUrlFor(path) : null;
}

export async function editorRenderInfo(projectId: string): Promise<EditorRenderInfo | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const [plan, sound, vo] = await Promise.all([getPlan(projectId), soundOf(projectId), getCurrentVoiceover(projectId)]);
  const scenes = plan ? await listScenes(plan.id) : [];
  const built = scenes.length ? await mediaFor(projectId, scenes) : null;
  const rows = await recentRenders(projectId);
  // Bring a build that is running (or just finished) up to date first.
  const newest = rows[0] ? await synced(rows[0]) : null;
  if (newest?.render) rows[0] = newest.render;
  const base = baseOf(rows);
  let video: EditorRenderInfo["video"] = null;
  let expired = false;
  for (const r of rows.filter((x) => x.video_path && x.status !== "failed" && x.status !== "building")) {
    const urls = await renderVideoUrl(projectId, r.id);
    if (urls) {
      const { data } = await studioDb().from("media_files").select("expires_at").eq("path", r.video_path!).maybeSingle();
      video = { renderId: r.id, kind: r.kind, url: urls.url, downloadUrl: urls.downloadUrl, expiresAt: (data as { expires_at: string | null } | null)?.expires_at ?? null, tEnd: r.t_end, approved: r.status === "approved" };
      break;
    }
    expired = true;
  }
  const running = rows[0]?.status === "building" ? rows[0] : null;
  const failedRow = rows[0]?.status === "failed" ? rows[0] : null;
  let failure: EditorRenderInfo["failure"] = null;
  if (failedRow) {
    const names = new Map(scenes.map((x) => [x.idx, x.description ?? ""]));
    failure = (await cardView(failedRow, names))?.failure ?? null;
  }
  const slots: Record<string, SlotKeys> = {};
  for (const w of built?.scenes ?? []) if (w.slots) slots[w.id] = Object.fromEntries(Object.entries(w.slots).map(([k, v]) => [k, { asset_id: v.asset_id, made: v.made, crop: v.crop }]));
  const cmp = plan
    ? compareWithBuild(base ? { hashes: base.scene_hashes, tEnd: base.kind === "sample" ? base.t_end : null } : null, built?.scenes ?? [], slots, plan.look, plan.character_style, sound, sound.musicTrackId)
    : { changed: [], soundChanged: false, inRange: 0 };
  const changed = cmp.changed;
  const soundChanged = cmp.soundChanged;
  const mode = rebuildMode(changed.length, cmp.inRange, soundChanged);
  const track = sound.musicEnabled ? await trackOf(sound.musicTrackId) : null;
  const trackPeaks = track ? ((await studioDb().from("music_tracks").select("peaks_path").eq("id", track.id).maybeSingle()).data as { peaks_path?: string | null } | null)?.peaks_path : null;
  return {
    video,
    expired: !video && expired,
    building: running ? { renderId: running.id, kind: running.kind, remix: Boolean((running.sound as Record<string, unknown>).remix), job: newest?.job ? toView(newest.job) : null } : null,
    failure,
    base: base ? { renderId: base.id, kind: base.kind, hashes: base.scene_hashes, tEnd: base.kind === "sample" ? base.t_end : null, approved: base.status === "approved" } : null,
    slots,
    trackId: sound.musicTrackId,
    changed,
    soundChanged,
    rebuild: { mode: mode.mode === "none" && !video && base ? "redraw" : mode.mode, big: mode.big, kind: base?.kind ?? null, blocked: base ? null : "Build the 2-minute sample on the Build tab first." },
    missing: [...(built?.media.missing ?? []), ...(built?.ai.missing ?? [])].map((m) => m.idx),
    peaks: { voiceUrl: await peaksUrl(vo?.peaks_path), voiceInline: vo?.peaks ?? null, musicUrl: await peaksUrl(trackPeaks) },
    music: { on: sound.musicEnabled, title: track?.title ?? null, fadeIn: sound.fadeIn, fadeOut: sound.fadeOut, underDb: sound.musicUnderDb, duration: track?.duration_seconds ?? null },
  };
}

/**
 * "Rebuild changes" (any member). Only the changed scenes are drawn (the rest come from the Phase 9 cache); when only
 * the sound changed the picture is kept bit for bit and the sound mixed again. Small edits keep the owner's approval of
 * the sample; more than 1 scene in 10 changed re-opens STOP 2 (a full video then waits for a new approved sample).
 */
export async function startEditorRebuild(me: Member, projectId: string): Promise<Ok<{ renderId: string; jobId: string; mode: "remix" | "redraw" }> | Fail> {
  const rows = await recentRenders(projectId);
  const newest = rows[0] ? (await synced(rows[0])).render : null;
  if (newest?.status === "building") return no("A build is already running. Wait for it to finish.");
  const base = baseOf(rows);
  if (!base) return no("Build the 2-minute sample on the Build tab first.");
  const steps = await getSteps(projectId);
  if (steps.find((s) => s.step_no === 4)?.state !== "done") return no("The scene plan is waiting for the owner's approval again. Rebuild after it is approved.");
  const p = await prepare(projectId, base.kind);
  if (!("plan" in p)) return p;
  const scenes = p.data.scenes as { id: string; t0: number }[];
  const current = scenes.map((w) => ({ id: w.id, t0: w.t0, hash: p.hashes[w.id] ?? "" }));
  const changed = changedScenes(base.scene_hashes, current, base.kind === "sample" ? base.t_end : null);
  const soundChanged = Object.keys(base.scene_hashes).length > 0 && base.scene_hashes[SOUND_KEY] !== p.hashes[SOUND_KEY];
  const inRange = base.kind === "sample" && base.t_end ? current.filter((c) => c.t0 < base.t_end! - 0.01).length : current.length;
  const plan = rebuildMode(changed.length, inRange, soundChanged);
  const alive = base.video_path ? !(await goneSet([base.video_path])).size : false;
  if (plan.mode === "none" && alive) return no("Nothing changed since the last build.");
  const actor = actorOf(me);
  const sampleApproved = base.kind === "sample" && base.status === "approved";
  // Counted since the owner's approval of the sample, so several small rebuilds cannot add up to a big change unseen.
  const sinceApproval = changeSinceApproval(sampleApproved ? base : approvedSampleOf(rows), current);
  const big = plan.big || Boolean(sinceApproval?.big);
  const changedCount = Math.max(changed.length, sinceApproval?.changed.length ?? 0);

  // A big change to an approved film: the owner sees a new 2-minute sample first (STOP 2 again).
  if (big && (sampleApproved || base.kind === "full")) {
    const ps = base.kind === "sample" ? p : await prepare(projectId, "sample");
    if (!("plan" in ps)) return ps;
    const r = await startRenderJob(me, projectId, "sample", ps, { soundExtra: { replaces: base.kind === "sample" ? base.id : null } });
    if (!r.ok) return r;
    await supersede(projectId, "sample", r.data.renderId);
    await addActivity(projectId, me.id, `${actor.name} changed ${changedCount} scenes in the editor since the owner approved the sample — more than 1 in 10, so the owner approves a new 2-minute sample.`);
    return { ok: true, data: { ...r.data, mode: "redraw" }, message: `${changedCount} scenes changed since the owner's approval — more than 1 in 10, so a new 2-minute sample is being built for the owner to approve.` };
  }
  if (base.kind === "full") {
    const sample = rows.find((r) => r.kind === "sample" && r.status !== "superseded" && r.status !== "failed");
    if (sample?.status !== "approved") return no("Approve the 2-minute sample first.");
  }
  const carry = sampleApproved ? { by: base.approved_by, at: base.approved_at, hashes: approvedHashesOf(base) } : null;
  const extra = { replaces: base.id, ...(carry ? { carry_approval: carry } : {}) };

  if (plan.mode === "remix" && alive) {
    const db = studioDb();
    const { data: row, error } = await db
      .from("renders")
      .insert({ project_id: projectId, kind: base.kind, look: p.plan.look, plan_id: p.plan.id, status: "building", t_end: base.t_end, sound: { ...(p.data.sound as Record<string, unknown>), ...extra, remix: true }, scene_hashes: p.hashes, created_by: me.id })
      .select(RENDER_COLUMNS)
      .single();
    if (error || !row) throw new Error("render not saved");
    const render = normalise(row as RenderRow);
    const r = await startJob({
      type: "render.remix",
      projectId,
      title: "Mixing the sound again",
      input: { ...p.data, render_id: render.id, from_render_id: base.id, kind: base.kind, t_end: base.t_end },
      files: { ...p.files, video: base.video_path! },
      actor,
    });
    if (!r.ok) {
      await patchRender(render.id, { status: "failed" });
      return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
    }
    await patchRender(render.id, { job_id: r.jobId });
    await supersede(projectId, base.kind, render.id);
    return { ok: true, data: { renderId: render.id, jobId: r.jobId, mode: "remix" }, message: "Only the sound changed — mixing it again on the same picture." };
  }

  const r = await startRenderJob(me, projectId, base.kind, p, { linkStep: !carry, soundExtra: extra });
  if (!r.ok) return r;
  await supersede(projectId, base.kind, r.data.renderId);
  const n = changed.length;
  return { ok: true, data: { ...r.data, mode: "redraw" }, message: n ? `Rebuilding — ${n} changed scene${n === 1 ? "" : "s"} drawn again, the rest reused.` : "Rebuilding the video." };
}

/** Phase 12 — `audio.peaks`: the waveform files the editor draws (voiceover and music, 20 points a second). */
export async function onPeaksComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const input = (job.input ?? {}) as Record<string, unknown>;
  if (!job.project_id) return;
  const mine = (p: unknown) => (typeof p === "string" && isStudioPath(p) && p.startsWith(`projects/${job.project_id}/`) ? p : null);
  const db = studioDb();
  const voice = mine(result.voice_peaks_path);
  if (voice && typeof input.voiceover_id === "string") await db.from("voiceovers").update({ peaks_path: voice }).eq("id", input.voiceover_id).eq("project_id", job.project_id);
  const music = mine(result.music_peaks_path);
  if (music && typeof input.track_id === "string") await db.from("music_tracks").update({ peaks_path: music }).eq("id", input.track_id).eq("project_id", job.project_id);
}

// ---------------------------------------------------------------- "Preview this scene" (Phase 10)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Three stills (start, middle, end) of one scene as it is in the edit panel (not yet saved), in about 10 seconds on the
 * worker's CPU pool (free). Any look the worker draws. The draft is checked against the scene schema first.
 */
export async function startScenePreview(me: Member, projectId: string, sceneId: string, draft: { kind: string; spec: Record<string, unknown> }): Promise<Ok<{ jobId: string }> | Fail> {
  if (!UUID_RE.test(projectId) || !UUID_RE.test(sceneId)) return no("That scene is not here.");
  const project = await getProject(projectId);
  if (!project) return no("That video is not here.");
  if (project.archived_at) return no("This video is archived. Restore it first.");
  const plan = await getPlan(projectId);
  if (!plan) return no("Plan the scenes first.");
  if (!BUILT_LOOKS.includes(plan.look) || !isLook(plan.look)) return no(`The ${plan.look} look is built in a later phase.`);
  const scene = (await listScenes(plan.id)).find((s) => s.id === sceneId);
  if (!scene) return no("That scene is not here. Reload the page.");
  const kind = String(draft?.kind ?? scene.kind);
  const spec = draft?.spec && typeof draft.spec === "object" && !Array.isArray(draft.spec) ? draft.spec : (scene.spec ?? {});
  const why = validateSpec(plan.look, kind, spec);
  if (why) return no(`This scene is not complete yet: ${why}.`);
  const channel = await getChannelById(project.channel_id);
  const built = await mediaFor(projectId, [{ ...scene, kind, spec }]);
  const files: Record<string, string> = { ...built.files };
  const data: Record<string, unknown> = {
    look: plan.look,
    scene: built.scenes[0],
    chapters: (await getChapters(projectId)).map((c) => ({ no: c.no, title: c.title })),
    channel_name: channel?.name ?? "",
    character_style: plan.character_style,
  };
  if (plan.look === "cards") {
    const sw = await sidesForWorker(projectId);
    data.sides = sw.sides;
    Object.assign(files, sw.files);
  }
  const r = await startJob({ type: "render.scene_stills", projectId, title: `Previewing scene ${scene.idx}`, input: { ...data, scene_id: scene.id }, files, actor: actorOf(me) });
  if (!r.ok) return no(r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message);
  return { ok: true, data: { jobId: r.jobId } };
}

/** The three stills of a finished preview job, as signed links (null while it runs or when it failed). */
export async function scenePreviewStills(projectId: string, jobId: string): Promise<{ at: string; url: string }[] | null> {
  if (!UUID_RE.test(jobId)) return null;
  const job = await loadJob(jobId);
  if (!job || job.project_id !== projectId || job.type !== "render.scene_stills" || job.status !== "done") return null;
  const stills = Array.isArray((job.result as Record<string, unknown> | null)?.stills) ? ((job.result as Record<string, unknown>).stills as Record<string, unknown>[]) : [];
  const out: { at: string; url: string }[] = [];
  for (const st of stills.slice(0, 3)) {
    const path = typeof st.path === "string" && isStudioPath(st.path) ? st.path : null;
    const url = path ? await signedUrlFor(path) : null;
    if (url) out.push({ at: String(st.at ?? ""), url });
  }
  return out;
}
