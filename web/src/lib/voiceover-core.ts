/**
 * Voiceover check (step 2): shapes and the pure rules for the check card. Safe for tests and the browser.
 * The worker measures; this file turns the numbers into the five rows, the accept rule and the step summary.
 */
import { formatDuration } from "@/lib/format";

export type Pause = [number, number];
export type LongSilence = { start: number; end: number; seconds: number; where: "start" | "inside" };
export type ClipPoint = { at: number; runs: number };
export type UnmatchedRun = { script: string; heard: string; t0: number; t1: number; sentences: number[]; words: number };
export type IntakeStatus = "checking" | "pass" | "warn" | "fail";

/** What the app keeps in `voiceovers.intake_report` beyond the measured columns. */
export type IntakeReport = {
  minSeconds?: number;
  channelName?: string;
  tooShort?: boolean;
  /** Set once the sentence timing has run against the script. */
  aligned?: boolean;
  alignFailed?: boolean;
  matchPercent?: number | null;
  heardPercent?: number | null;
  unmatchedRuns?: UnmatchedRun[];
  /** The project had no script; the heard text became the script (Assumed A5.3). */
  scriptFromVoice?: boolean;
  /** Changed lines the member said they will re-record (by the run's first sentence index). */
  rerecord?: number[];
  /** Ticked "I have listened to these" when accepting with amber rows. */
  listened?: boolean;
  /** Phase A2: accepted by an automatic video's checker ("Passed the automatic check"), not by a person listening. */
  autoCheck?: string;
};

export type VoiceoverRow = {
  id: string;
  project_id: string;
  source: "upload" | "take";
  take_id: string | null;
  name: string;
  original_path: string;
  wav_path: string | null;
  duration_seconds: number | null;
  lufs: number | null;
  true_peak_db: number | null;
  clip_points: ClipPoint[];
  long_silences: LongSilence[];
  pauses: Pause[];
  peaks: number[] | null;
  /** Phase 12: the editor's waveform file (20 points a second), 10 days like the WAV. */
  peaks_path?: string | null;
  intake_status: IntakeStatus;
  intake_report: IntakeReport;
  job_id: string | null;
  accepted_by: string | null;
  accepted_at: string | null;
  is_current: boolean;
  created_by: string | null;
  created_at: string;
};

export const VOICEOVER_COLUMNS =
  "id, project_id, source, take_id, name, original_path, wav_path, duration_seconds, lufs, true_peak_db, clip_points, long_silences, pauses, peaks, peaks_path, intake_status, intake_report, job_id, accepted_by, accepted_at, is_current, created_by, created_at";

export type RowLevel = "ok" | "warn" | "bad" | "wait" | "info";
export type RowItem = { label: string; at: number };
export type CheckRow = { id: "length" | "silences" | "clipping" | "script" | "loudness"; title: string; level: RowLevel; line: string; items: RowItem[] };

/** Under this word-match figure the timing panel and row 4 warn "Low match" (Assumed A5.6: information only). */
export const LOW_MATCH = 40;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : v != null && Number.isFinite(Number(v)) ? Number(v) : null);

/** "−16.2" with a real minus sign. */
export function signed(n: number, digits = 1): string {
  const s = Math.abs(n).toFixed(digits);
  return n < 0 ? `−${s}` : s;
}

export function seconds1(n: number): string {
  return `${(Math.round(n * 10) / 10).toFixed(1)} s`;
}

export function isTooShort(duration: number, minSeconds: number): boolean {
  return minSeconds > 0 && duration <= minSeconds;
}

/** The five rows of the check card. */
export function checkRows(vo: Pick<VoiceoverRow, "intake_status" | "duration_seconds" | "lufs" | "clip_points" | "long_silences" | "intake_report">): CheckRow[] {
  const r = vo.intake_report ?? {};
  const duration = num(vo.duration_seconds);
  const measured = duration !== null;
  const min = num(r.minSeconds) ?? 0;
  const rows: CheckRow[] = [];

  if (!measured) {
    rows.push({ id: "length", title: "Length", level: "wait", line: "Measuring…", items: [] });
  } else if (isTooShort(duration, min)) {
    rows.push({
      id: "length",
      title: "Length",
      level: "bad",
      line: `This voiceover is ${formatDuration(duration)}. It must be above ${formatDuration(min)}. Add lines or re-record.`,
      items: [],
    });
  } else {
    const minLine = min > 0 ? ` Minimum for ${r.channelName || "this channel"} is ${formatDuration(min)}.` : "";
    rows.push({ id: "length", title: "Length", level: "ok", line: `${formatDuration(duration)}.${minLine}`, items: [] });
  }

  const longs = Array.isArray(vo.long_silences) ? vo.long_silences : [];
  rows.push(
    !measured
      ? { id: "silences", title: "Long silences", level: "wait", line: "Measuring…", items: [] }
      : longs.length === 0
        ? { id: "silences", title: "Long silences", level: "ok", line: "None", items: [] }
        : {
            id: "silences",
            title: "Long silences",
            level: "warn",
            line: longs.map((s) => `${seconds1(s.seconds)} of silence ${s.where === "start" ? "at the start" : `at ${formatDuration(s.start)}`}`).join("; "),
            items: longs.map((s) => ({ label: `${seconds1(s.seconds)} at ${formatDuration(s.start)}`, at: Math.max(0, s.start - 1) })),
          },
  );

  const clips = Array.isArray(vo.clip_points) ? vo.clip_points : [];
  rows.push(
    !measured
      ? { id: "clipping", title: "Clipping (distortion)", level: "wait", line: "Measuring…", items: [] }
      : clips.length === 0
        ? { id: "clipping", title: "Clipping (distortion)", level: "ok", line: "None", items: [] }
        : {
            id: "clipping",
            title: "Clipping (distortion)",
            level: "warn",
            line: `Loud distortion at ${clips.map((c) => formatDuration(c.at)).join(", ")}`,
            items: clips.map((c) => ({ label: formatDuration(c.at), at: Math.max(0, c.at - 1) })),
          },
  );

  const runs = Array.isArray(r.unmatchedRuns) ? r.unmatchedRuns : [];
  const match = num(r.matchPercent);
  if (r.scriptFromVoice) {
    rows.push({ id: "script", title: "Matches the script", level: "warn", line: "Script made from the voiceover — please read it once and fix names.", items: [] });
  } else if (r.alignFailed) {
    rows.push({ id: "script", title: "Matches the script", level: "warn", line: "Could not match the voice to the script. Press Check again.", items: [] });
  } else if (!r.aligned) {
    rows.push({ id: "script", title: "Matches the script", level: "wait", line: measured ? "Matching against the script…" : "Waiting for the words…", items: [] });
  } else {
    const heard = num(r.heardPercent) ?? 0;
    const low = match !== null && match < LOW_MATCH;
    const parts = [`${Math.round(heard)}% of the script heard`];
    if (runs.length) parts.push(`${runs.length} line${runs.length === 1 ? "" : "s"} changed or missing`);
    if (low) parts.push("Low match. Check that this is the right script");
    rows.push({
      id: "script",
      title: "Matches the script",
      level: runs.length || low ? "warn" : "ok",
      line: parts.join(". ") + ".",
      items: runs.map((run) => ({ label: formatDuration(run.t0), at: Math.max(0, run.t0 - 0.5) })),
    });
  }

  const lufs = num(vo.lufs);
  rows.push({
    id: "loudness",
    title: "Loudness",
    level: measured ? "info" : "wait",
    line: !measured ? "Measuring…" : lufs === null ? "Could not measure (will be evened out in the final video)" : `${signed(lufs)} LUFS (will be evened out in the final video)`,
    items: [],
  });
  return rows;
}

/** Stored status: fail when too short; warn when anything is amber; pass otherwise; checking while measuring. */
export function statusOf(rows: CheckRow[]): IntakeStatus {
  if (rows.some((r) => r.level === "bad")) return "fail";
  if (rows.some((r) => r.level === "wait")) return "checking";
  if (rows.some((r) => r.level === "warn")) return "warn";
  return "pass";
}

export type AcceptCheck = { ok: true } | { ok: false; reason: string };

/**
 * Accept voiceover: never while the check is running; amber rows need "I have listened to these". A red Length row
 * blocks it unless the owner overrides (ticks "Use it anyway" or marked step 2 done).
 */
export function canAccept(rows: CheckRow[], listened: boolean, opts: { ownerOverride?: boolean } = {}): AcceptCheck {
  if (rows.some((r) => r.level === "bad") && !opts.ownerOverride) return { ok: false, reason: "The voiceover is too short. Add lines or re-record." };
  if (rows.some((r) => r.level === "wait")) return { ok: false, reason: "Wait for the check to finish." };
  if (rows.some((r) => r.level === "warn") && !listened) return { ok: false, reason: "Tick “I have listened to these” first." };
  return { ok: true };
}

/** Step 2 summary line: "Voiceover is 9:21, no problems". */
export function acceptSummary(duration: number, rows: CheckRow[]): string {
  const warns = rows.filter((r) => r.level === "warn").length;
  const len = formatDuration(duration);
  return warns === 0 ? `Voiceover is ${len}, no problems` : `Voiceover is ${len}, ${warns} item${warns === 1 ? "" : "s"} listened to and accepted`;
}

export const VOICEOVER_EXPIRED = "This voiceover was deleted by the 10-day cleanup. Upload it again to continue.";

/** Short sentence for a voiceover row's state (Voice tab header). */
export function statusLine(status: IntakeStatus, acceptedAt: string | null, autoCheck?: string | null): string {
  if (acceptedAt) return autoCheck ? `Accepted — ${autoCheck.charAt(0).toLowerCase()}${autoCheck.slice(1)}` : "Accepted";
  return { checking: "Checking", pass: "Checked — no problems", warn: "Checked — listen to the amber items", fail: "Too short" }[status];
}

// ---------------------------------------------------------------- script edits

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * "Update script to what was said": replaces the changed words in the script with what was heard.
 * The words are found with any whitespace between them (the script may have line breaks). Null when not found.
 */
export function replaceInScript(script: string, from: string, to: string): string | null {
  const words = from.trim().split(/\s+/).filter(Boolean);
  if (!words.length || !to.trim()) return null;
  const re = new RegExp(words.map(escapeRe).join("\\s+"));
  const m = re.exec(script);
  if (!m) return null;
  return script.slice(0, m.index) + to.trim() + script.slice(m.index + m[0].length);
}

/** Heard words → a script with paragraphs at the longer pauses (no-script case, Assumed A5.3). */
export function scriptFromWords(words: { w: string; s: number; e: number }[], paragraphGap = 1.0): string {
  const paras: string[][] = [[]];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (i > 0 && w.s - words[i - 1]!.e >= paragraphGap && /[.!?…]["'”’)]*$/.test(words[i - 1]!.w)) paras.push([]);
    paras[paras.length - 1]!.push(w.w.trim());
  }
  return paras
    .map((p) => p.join(" ").trim())
    .filter(Boolean)
    .join("\n\n");
}
