/** Project shapes and small pure helpers shared by pages, actions and tests. */
import type { Look } from "@/lib/channels-core";
import type { ProjectStatus } from "@/lib/steps-core";

export type StartMode = "script" | "voiceover" | "research";

export type Project = {
  id: string;
  channel_id: string;
  title: string;
  start_mode: StartMode;
  look: Look;
  script_text: string;
  script_version: number;
  facts_already_fixed: string;
  planned_publish_at: string | null;
  status: ProjectStatus;
  current_step: number;
  cover_path: string | null;
  is_test: boolean;
  music_enabled: boolean;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** Phase 5 columns: read on their own (CAPTION_COLUMNS), not part of PROJECT_COLUMNS. */
  caption_style_id?: string | null;
  burn_captions?: boolean;
  caption_options?: Record<string, unknown>;
  voiceover_changed_at?: string | null;
};

export const PROJECT_COLUMNS =
  "id, channel_id, title, start_mode, look, script_text, script_version, facts_already_fixed, planned_publish_at, status, current_step, cover_path, is_test, music_enabled, archived_at, created_by, created_at, updated_at";

export const LIST_COLUMNS = "id, channel_id, title, start_mode, look, planned_publish_at, status, current_step, cover_path, archived_at, created_at, updated_at";

export type ProjectCard = Pick<
  Project,
  "id" | "channel_id" | "title" | "start_mode" | "look" | "planned_publish_at" | "status" | "current_step" | "cover_path" | "archived_at" | "created_at" | "updated_at"
>;

export const DEFAULT_WPM = 179;

/** Words in a script (anything between spaces that has a letter or digit). */
export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Estimated spoken length in seconds at the channel's reading speed. */
export function estimateSeconds(words: number, wpm: number = DEFAULT_WPM): number {
  if (words <= 0 || wpm <= 0) return 0;
  return Math.round((words / wpm) * 60);
}

/** Paragraphs as the Script tab numbers them (blank lines split paragraphs). */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** IST date (YYYY-MM-DD) + time (HH:MM) to a UTC ISO string. Null when the date is empty. */
export function istToUtcIso(date: string, time: string = "00:00"): string | null {
  if (!date) return null;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time || "00:00");
  if (!d || !t) return null;
  const ms = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2])) - 330 * 60_000;
  const out = new Date(ms);
  return Number.isNaN(out.getTime()) ? null : out.toISOString();
}

/** UTC ISO to IST date and time strings for form inputs. */
export function utcToIstParts(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: "", time: "00:00" };
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

/** Escapes a search term for a Postgres ILIKE pattern. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export const VOICEOVER_TYPES: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};
export const VOICEOVER_MAX_BYTES = 500 * 1024 * 1024;
/** Files over this go up with resumable (tus) uploads. */
export const RESUMABLE_OVER_BYTES = 6 * 1024 * 1024;

/** Checks a chosen voiceover file. Returns its extension or a plain error. */
export function checkVoiceoverFile(name: string, bytes: number): { ok: true; ext: string } | { ok: false; error: string } {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (!(ext in VOICEOVER_TYPES)) return { ok: false, error: "Choose an MP3, WAV or M4A file." };
  if (bytes <= 0) return { ok: false, error: "This file is empty." };
  if (bytes > VOICEOVER_MAX_BYTES) return { ok: false, error: "This file is over 500 MB. Export a smaller MP3 and try again." };
  return { ok: true, ext };
}
