/**
 * Phase 9 — the video builder: pure helpers shared by the server, the Build and Check tabs and the tests.
 * No server imports. The worker does all drawing and sound work; this file only prepares its input and reads results.
 */

import { mediaNeedFor, slotsFor, type Slot } from "@/lib/assets-core";
import { formatINR } from "@/lib/format";

export type RenderKind = "sample" | "full";
export type RenderStatus = "building" | "ready" | "failed" | "approved" | "changes_asked" | "superseded";

export type AutoCheck = { key: string; ok: boolean; line: string; skipped?: boolean; [k: string]: unknown };
export type FrameMeta = { t: number; scene_id?: string | null; scene_idx: number; chapter_no?: number; chapter_label?: string; path?: string; blank?: boolean };
export type RenderPart = { no: number; job_id: string | null; path: string | null; done: boolean };

export type RenderRow = {
  id: string;
  project_id: string;
  kind: RenderKind;
  look: string;
  plan_id: string | null;
  status: RenderStatus;
  t_end: number | null;
  video_path: string | null;
  sheet_path: string | null;
  duration_video: number | null;
  duration_audio: number | null;
  lufs: number | null;
  true_peak_db: number | null;
  bytes: number | null;
  auto_checks: AutoCheck[];
  frames: FrameMeta[];
  more_frames: FrameMeta[];
  parts: RenderPart[];
  sound: Record<string, unknown>;
  scenes_drawn: number | null;
  scenes_reused: number | null;
  failed_scene: number | null;
  /** Phase 12: { scene id: the hash each scene was built from } — the editor marks scenes whose hash moved as "changed". */
  scene_hashes: Record<string, string>;
  job_id: string | null;
  approved_by: string | null;
  approved_at: string | null;
  change_comment: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export const RENDER_COLUMNS =
  "id, project_id, kind, look, plan_id, status, t_end, video_path, sheet_path, duration_video, duration_audio, lufs, true_peak_db, bytes, auto_checks, frames, more_frames, parts, sound, scenes_drawn, scenes_reused, failed_scene, scene_hashes, job_id, approved_by, approved_at, change_comment, created_by, created_at, updated_at";

// ---------------------------------------------------------------- sound settings

export const SFX_LEVELS = [
  { db: -24, label: "Quiet" },
  { db: -20, label: "Normal" },
  { db: -16, label: "Loud" },
] as const;
export const MUSIC_UNDER = { min: -22, max: -18, default: -20 } as const;
export const MUSIC_SECONDS = { min: 30, max: 120, default: 60 } as const;
export const MUSIC_EXTS = ["mp3", "wav", "m4a"] as const;
export const MUSIC_MAX_BYTES = 50 * 1024 * 1024;
/** ElevenLabs Music when the price row is missing (Assumed A9.3). */
export const MUSIC_USD_PER_MINUTE = 0.5;

export type SoundSettings = {
  sfxEnabled: boolean;
  sfxLevelDb: number;
  musicEnabled: boolean;
  musicUnderDb: number;
  fadeIn: number;
  fadeOut: number;
  loop: boolean;
};

export const DEFAULT_SOUND: SoundSettings = { sfxEnabled: true, sfxLevelDb: -20, musicEnabled: false, musicUnderDb: -20, fadeIn: 2, fadeOut: 3, loop: true };

/** Keeps every value inside what the database allows; null when the input is not a sound setting at all. */
export function cleanSound(v: unknown): SoundSettings | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const level = Number(o.sfxLevelDb);
  const under = Number(o.musicUnderDb);
  const fin = Number(o.fadeIn);
  const fout = Number(o.fadeOut);
  if (typeof o.sfxEnabled !== "boolean" || typeof o.musicEnabled !== "boolean" || typeof o.loop !== "boolean") return null;
  if (!SFX_LEVELS.some((l) => l.db === level)) return null;
  if (!Number.isInteger(under) || under < MUSIC_UNDER.min || under > MUSIC_UNDER.max) return null;
  if (!Number.isFinite(fin) || fin < 0 || fin > 10 || !Number.isFinite(fout) || fout < 0 || fout > 10) return null;
  return { sfxEnabled: o.sfxEnabled, sfxLevelDb: level, musicEnabled: o.musicEnabled, musicUnderDb: under, fadeIn: Math.round(fin * 10) / 10, fadeOut: Math.round(fout * 10) / 10, loop: o.loop };
}

/** ₹ for an AI-made track of `seconds` (rule 4: shown before it runs, reserved against the cap). */
export function musicCostInr(seconds: number, usdPerMinute: number, usdInrRate: number): { inr: number; usd: number } {
  const s = Math.min(MUSIC_SECONDS.max, Math.max(MUSIC_SECONDS.min, Math.round(seconds)));
  const usd = Math.round((s / 60) * usdPerMinute * 10000) / 10000;
  return { usd, inr: Math.round(usd * usdInrRate * 100) / 100 };
}

export type MusicMeta = { title: string; artist: string; licence: string; credit: string };

/** Upload checks: the rights tick and a credit are required (build decisions: keep the licence and credit with the project). */
export function musicUploadProblem(fileName: string, bytes: number, rights: boolean, meta: MusicMeta): string | null {
  const ext = (fileName.split(".").pop() ?? "").toLowerCase();
  if (!(MUSIC_EXTS as readonly string[]).includes(ext)) return "Upload an MP3, WAV or M4A file.";
  if (!Number.isFinite(bytes) || bytes <= 0) return "Upload the file again.";
  if (bytes > MUSIC_MAX_BYTES) return "Music files can be up to 50 MB.";
  if (!rights) return "Tick “I have the rights to use this track” first.";
  if (!meta.title.trim()) return "Type the track title.";
  if (!meta.licence.trim()) return "Type the licence or where the track is from.";
  if (!meta.credit.trim()) return "Type the credit line (it goes into the description).";
  if (meta.title.length > 200 || meta.artist.length > 200 || meta.licence.length > 300 || meta.credit.length > 500) return "One of the fields is too long.";
  return null;
}

// ---------------------------------------------------------------- worker input

export type RenderSceneIn = { id: string; idx: number; chapter_no: number; t0: number; t1: number; kind: string; spec: Record<string, unknown>; spec_hash: string; description: string };
export type SlotIn = { scene_id: string; slot: Slot; asset_id: string | null };
export type AssetIn = {
  id: string;
  path: string | null;
  card_path: string | null;
  cutout_path: string | null;
  treatment: string | null;
  crop: Record<string, number> | null;
  gate: string;
  width: number | null;
  fetch_state: string;
  kind: string;
};

export type WorkerScene = {
  id: string;
  idx: number;
  chapter_no: number;
  t0: number;
  t1: number;
  kind: string;
  spec: Record<string, unknown>;
  spec_hash: string;
  /** Phase 12: the picture hash (kind, spec without sound effects, timing, slot files) the editor compares. */
  edit_hash?: string;
  slots?: Record<string, { asset_id: string; file: string; made: string; crop: Record<string, number> | null; gate: string; max_draw_width?: number | null }>;
};

export type MediaReadiness = { needed: number; ready: number; missing: { idx: number; description: string; need: "photo" | "recording" | "ai_picture" | "ai_clip" }[] };

/**
 * Scenes as the worker's render engine reads them, plus the storage paths of every photo it needs.
 * A slot whose photo is missing (or whose file is gone) is left out: the sample draws "Photo missing", the full video refuses.
 */
export function workerScenes(
  scenes: RenderSceneIn[],
  slots: SlotIn[],
  assets: AssetIn[],
  fileGone: (path: string) => boolean = () => false,
): { scenes: WorkerScene[]; files: Record<string, string>; media: MediaReadiness; ai: MediaReadiness } {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const files: Record<string, string> = {};
  const media: MediaReadiness = { needed: 0, ready: 0, missing: [] };
  const ai: MediaReadiness = { needed: 0, ready: 0, missing: [] };
  const out: WorkerScene[] = [];
  for (const s of [...scenes].sort((a, b) => a.t0 - b.t0)) {
    const need = mediaNeedFor(s.kind, s.spec ?? {});
    const ws: WorkerScene = { id: s.id, idx: s.idx, chapter_no: s.chapter_no || 1, t0: s.t0, t1: s.t1, kind: s.kind, spec: s.spec ?? {}, spec_hash: s.spec_hash };
    if (s.kind === "ai_picture" || s.kind === "ai_clip") {
      // Phase 11: the painted picture or the clip in use (only an asset of the same kind; never a real photo's slot).
      ai.needed += 1;
      const row = slots.find((r) => r.scene_id === s.id && r.slot === "main");
      const a = row?.asset_id ? byId.get(row.asset_id) : undefined;
      if (!a || a.kind !== s.kind || a.fetch_state !== "ready" || !a.path || fileGone(a.path)) {
        ai.missing.push({ idx: s.idx, description: s.description, need: s.kind });
      } else {
        ai.ready += 1;
        const key = `a_${a.id.replace(/-/g, "").slice(0, 12)}_ai`;
        files[key] = a.path;
        ws.slots = { main: { asset_id: a.id, file: key, made: "", crop: null, gate: "pass" } };
      }
    } else if (need) {
      const filled: WorkerScene["slots"] = {};
      let missing = false;
      for (const slot of slotsFor(s.kind)) {
        media.needed += 1;
        const row = slots.find((r) => r.scene_id === s.id && r.slot === slot);
        const a = row?.asset_id ? byId.get(row.asset_id) : undefined;
        const made = a?.treatment === "cutout" && a.cutout_path ? "cutout" : a?.treatment === "photo_card" && a.card_path ? "photo_card" : "";
        const path = made === "cutout" ? a?.cutout_path : made === "photo_card" ? a?.card_path : a?.path;
        if (!a || a.kind === "ai_picture" || a.kind === "ai_clip" || a.fetch_state !== "ready" || a.gate === "reject" || !path || fileGone(path)) {
          missing = true;
          continue;
        }
        media.ready += 1;
        const key = `a_${a.id.replace(/-/g, "").slice(0, 12)}_${made || "orig"}`;
        files[key] = path;
        filled[slot] = { asset_id: a.id, file: key, made, crop: made ? null : a.crop, gate: a.gate, max_draw_width: a.width ? Math.round(a.width / 1.15) : null };
      }
      if (missing) media.missing.push({ idx: s.idx, description: s.description, need });
      if (Object.keys(filled).length) ws.slots = filled;
    }
    out.push(ws);
  }
  return { scenes: out, files, media, ai };
}

/** Photo scenes still missing a usable photo, and AI scenes not painted yet (Phase 11), block the full video. */
export function blocksFull(media: MediaReadiness): boolean {
  return media.missing.some((m) => m.need === "photo" || m.need === "ai_picture" || m.need === "ai_clip");
}

/** Films longer than 20 minutes build as two halves split at a scene boundary near the middle, then joined (A9.7). */
export const HALVES_OVER_SECONDS = 20 * 60;
export function splitParts(scenes: { t0: number }[], duration: number): { no: number; scene_from: number; scene_to: number }[] | null {
  if (duration <= HALVES_OVER_SECONDS || scenes.length < 2) return null;
  const sorted = [...scenes].sort((a, b) => a.t0 - b.t0);
  let mid = sorted.findIndex((s) => s.t0 >= duration / 2);
  if (mid <= 0) mid = Math.floor(sorted.length / 2);
  return [
    { no: 1, scene_from: 0, scene_to: mid },
    { no: 2, scene_from: mid, scene_to: sorted.length },
  ];
}

// ---------------------------------------------------------------- reading results

/** The sample's end as the worker picked it, or the plan's target when unknown (A9.1). */
export function sampleLengthText(tEnd: number | null): string {
  if (!tEnd) return "about 2 minutes";
  return clock(tEnd);
}

export function clock(seconds: number | null | undefined, decimals = 0): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return "—";
  const s = Math.max(0, Number(seconds));
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  if (decimals) return `${m}:${rest.toFixed(decimals).padStart(3 + decimals, "0")}`;
  const r = Math.round(rest);
  return r === 60 ? `${m + 1}:00` : `${m}:${String(r).padStart(2, "0")}`;
}

export function sizeText(bytes: number | null | undefined): string {
  const b = Number(bytes);
  if (!Number.isFinite(b) || b <= 0) return "—";
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(b / 1024 ** 2))} MB`;
}

/** "Deleted in 23 h 50 min" (rule 6), or null when the file has no expiry. */
export function deleteCountdown(expiresAt: string | null | undefined, now = Date.now()): string | null {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return "Deleted";
  const mins = Math.floor(ms / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h >= 48) return `Deleted in ${Math.floor(h / 24)} days ${h % 24} h`;
  return h > 0 ? `Deleted in ${h} h ${m} min` : `Deleted in ${m} min`;
}

/** "about 9 minutes left" from how far a job is and how long it has run. */
export function timeLeft(percent: number, startedAt: string | null, now = Date.now()): string | null {
  if (!startedAt || percent < 5 || percent >= 100) return null;
  const ran = (now - new Date(startedAt).getTime()) / 1000;
  if (!Number.isFinite(ran) || ran < 20) return null;
  const left = (ran * (100 - percent)) / percent;
  const mins = Math.max(1, Math.round(left / 60));
  return mins === 1 ? "about 1 minute left" : `about ${mins} minutes left`;
}

/** The plan's failure text for a render that stopped at a scene. */
export function failedSceneText(idx: number, description: string): { what: string; try: string } {
  const name = description.trim() ? ` ('${description.trim().slice(0, 60)}')` : "";
  return {
    what: `The video could not be built at scene ${idx}${name}.`,
    try: `Try this instead: open scene ${idx} and change its photo, or switch it to a text card, then build again.`,
  };
}

/** The words being spoken around time t (for the contact sheet), from the timed words of the alignment. */
export function wordsAt(words: { w: string; s: number; e: number }[], t: number, count = 8): string {
  if (!words.length) return "";
  let k = words.findIndex((w) => w.e >= t);
  if (k < 0) k = words.length - 1;
  const from = Math.max(0, k - Math.floor(count / 2));
  return words
    .slice(from, from + count)
    .map((w) => w.w)
    .join(" ");
}

// ---------------------------------------------------------------- quality check (step 7)

export const MANUAL_TICKS = [
  { key: "picture_matches", label: "Picture matches what the voice is saying" },
  { key: "names_spelling", label: "No wrong names or spelling on screen" },
  { key: "chapters_on_time", label: "Chapter headings appear on time" },
  { key: "ai_blend", label: "AI pictures/clips blend in and show no wrong logos" },
  { key: "audio_clean", label: "Audio is clean and even" },
  { key: "played_once", label: "I played the video once" },
] as const;
export type ManualKey = (typeof MANUAL_TICKS)[number]["key"];

export const CHECK_NAMES: Record<string, string> = {
  av_sync: "Picture and sound match",
  loudness: "Loudness",
  length: "Length",
  stills: "No long stills",
  pauses: "Cuts on pauses",
  blank: "No blank scenes",
  delays: "Every item appears",
  labels: "No “AI illustration” labels",
  chapters: "Chapter labels",
  spelling: "On-screen spelling",
  sections: "Footage stays in its section",
  hook_words: "Hook captions match the words",
  quote_sources: "Every quote has a source",
  map_labels: "Map labels fit on screen",
  size: "Picture size and frame rate",
  palette: "Look colours",
};

export type TickRow = { key: string; ticked_by: string | null; ticked_at: string; override_reason: string | null };

export function isManualKey(k: string): k is ManualKey {
  return MANUAL_TICKS.some((m) => m.key === k);
}

/** Can "Mark quality check done" go ahead? All automatic checks green or overridden (owner, with a reason) and all manual ticks. */
export function qcProblems(checks: AutoCheck[], ticks: TickRow[]): string[] {
  const out: string[] = [];
  const by = new Map(ticks.map((t) => [t.key, t]));
  const red = checks.filter((c) => !c.ok && !by.get(`override_${c.key}`)?.override_reason);
  if (red.length) out.push(`Fix or override: ${red.map((c) => CHECK_NAMES[c.key] ?? c.key).join(", ")}.`);
  const open = MANUAL_TICKS.filter((m) => !by.has(m.key));
  if (open.length) out.push(`Tick: ${open.map((m) => m.label).join("; ")}.`);
  return out;
}

/** Spelling of on-screen text (web side): words not in the script, the brand list or common words, with their scene. */
export function spellingCheck(perScene: { idx: number; words: string[] }[]): AutoCheck {
  const bad = perScene.filter((s) => s.words.length);
  if (!bad.length) return { key: "spelling", ok: true, line: "No spelling problems in on-screen text — OK" };
  const list = bad.slice(0, 8).map((s) => `scene ${s.idx}: ${s.words.slice(0, 4).join(", ")}`);
  return { key: "spelling", ok: false, line: `Check these words — ${list.join("; ")}`, scenes: bad.map((s) => s.idx) };
}

/** "every-dead-phone-sample.mp4" / "every-dead-phone.mp4": a safe file name for the download link. */
export function downloadName(title: string, kind: RenderKind): string {
  const stem =
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "video";
  return `${stem}${kind === "sample" ? "-sample" : ""}.mp4`;
}

export function costLine(inr: number): string {
  return `About ${formatINR(inr)}`;
}
