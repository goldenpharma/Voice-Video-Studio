/**
 * Auto video, Phase A5 (pure): the automatic checks of a finished build. `sample_check` stands in for STOP 2 in an
 * automatic run (owner rule G5) and `full_check` for the person's quality check (step 7). No server imports, so the
 * stages and the tests share it. Manual videos keep the owner's STOP 2 and the Check tab's own ticks.
 *
 * A build passes when:
 * - it finished with a video file;
 * - loudness is −15…−13 LUFS and the true peak at or below −1.4 dB (rule 16 aims for −14 LUFS and −1.5 dB);
 * - picture and sound lengths are within 50 ms (rule 16);
 * - no scene shows a "Photo missing" (or "AI picture missing") placeholder;
 * - no still stays on screen longer than 12 s, when the build reports it (rule 17);
 * - every other automatic check the build already worked out is green (cuts on pauses, blank scenes, labels, size,
 *   look colours, spelling …);
 * - full video only: at least the channel's minimum length, and the chapter headings are in the video.
 * Nothing here ever overrides a red check (the owner-only override stays the owner's).
 */
import { formatDuration } from "@/lib/format";
import { CHECK_NAMES, type AutoCheck, type RenderKind, type RenderStatus } from "@/lib/render-core";
import { problemLines } from "@/lib/auto/scene-check-core";

export const LUFS_RANGE = { min: -15, max: -13 } as const;
export const PEAK_MAX_DB = -1.4;
export const SYNC_MAX_SECONDS = 0.05;
export const STILL_MAX_SECONDS = 12;

/** A scene that was built with a placeholder because its photo (or AI picture / clip) was missing. */
export type MissingMedia = { idx: number; t0: number; need: string };

export type RenderCheckFacts = {
  kind: RenderKind;
  status: RenderStatus;
  hasFile: boolean;
  lufs: number | null;
  truePeakDb: number | null;
  durationVideo: number | null;
  durationAudio: number | null;
  /** The sample's end (only its first part was built). */
  tEnd: number | null;
  autoChecks: AutoCheck[];
  missingMedia: MissingMedia[];
  /** Full video: the channel's minimum length in seconds (0 = none). */
  minSeconds: number;
};

export type RenderVerdict = { pass: true; summary: string } | { pass: false; problems: string[] };

/** Checks with their own rule here (the rest are read as "any other red check"). */
const OWN_RULES = new Set(["loudness", "av_sync", "stills", "length", "chapters"]);

function db(v: number): string {
  return v.toFixed(1).replace("-", "−");
}

function scenesOf(c: AutoCheck | undefined): number[] {
  return Array.isArray(c?.scenes) ? (c.scenes as unknown[]).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0) : [];
}

function sceneList(nums: number[], max = 4): string {
  const shown = nums.slice(0, max).join(", ");
  return `${nums.length === 1 ? "Scene" : "Scenes"} ${shown}${nums.length > max ? ` and ${nums.length - max} more` : ""}`;
}

const NEED_WORDS: Record<string, string> = { photo: "Photo missing", recording: "Recording missing", ai_picture: "AI picture missing", ai_clip: "AI clip missing" };

/** Placeholders inside what was built (the sample only shows its first part). */
export function placeholdersIn(f: Pick<RenderCheckFacts, "kind" | "tEnd" | "missingMedia">): MissingMedia[] {
  const end = f.kind === "sample" && f.tEnd ? f.tEnd : Infinity;
  return f.missingMedia.filter((m) => m.t0 < end).sort((a, b) => a.t0 - b.t0);
}

export function judgeRender(f: RenderCheckFacts): RenderVerdict {
  const what = f.kind === "sample" ? "sample" : "full video";
  if (!(f.status === "ready" || f.status === "approved") || !f.hasFile) return { pass: false, problems: [`The ${what} did not finish with a video file`] };
  const problems: string[] = [];
  const by = new Map(f.autoChecks.map((c) => [c.key, c]));

  // Loudness and peak (the worker measured the finished file).
  if (f.lufs === null || f.truePeakDb === null) problems.push("Loudness could not be measured");
  else {
    if (f.lufs < LUFS_RANGE.min || f.lufs > LUFS_RANGE.max) problems.push(`Loudness is ${db(f.lufs)} LUFS; it needs ${db(LUFS_RANGE.min)} to ${db(LUFS_RANGE.max)} LUFS (aim for −14)`);
    if (f.truePeakDb > PEAK_MAX_DB) problems.push(`The loudest peak is ${db(f.truePeakDb)} dB; it needs to be at or below ${db(PEAK_MAX_DB)} dB`);
  }

  // Picture and sound lengths.
  if (f.durationVideo === null || f.durationAudio === null) problems.push("The picture and sound lengths could not be read");
  else {
    const gap = Math.abs(f.durationVideo - f.durationAudio);
    if (gap > SYNC_MAX_SECONDS + 1e-9) problems.push(`Picture and sound lengths differ by ${gap.toFixed(2)} s (at most 0.05 s)`);
  }

  // Placeholders.
  const holes = placeholdersIn(f);
  if (holes.length) {
    const kinds = [...new Set(holes.map((h) => NEED_WORDS[h.need] ?? "Photo missing"))];
    const shown = holes.slice(0, 4).map((h) => `${h.idx} (${formatDuration(h.t0)})`).join(", ");
    problems.push(`${holes.length === 1 ? "Scene" : "Scenes"} ${shown}${holes.length > 4 ? ` and ${holes.length - 4} more` : ""} show${holes.length === 1 ? "s" : ""} a “${kinds.join("” / “")}” card`);
  }

  // Long stills, when the build reports them.
  const stills = by.get("stills");
  if (stills && !stills.ok) {
    const sc = scenesOf(stills);
    problems.push(sc.length ? `${sceneList(sc)} keep${sc.length === 1 ? "s" : ""} one still picture on screen longer than ${STILL_MAX_SECONDS} seconds` : `A still picture stays on screen longer than ${STILL_MAX_SECONDS} seconds`);
  }

  // Full video: the channel's minimum length and the chapter headings.
  let lengthOk = true;
  if (f.kind === "full") {
    const len = f.durationVideo ?? 0;
    const lengthCheck = by.get("length");
    if ((f.minSeconds > 0 && len + 1e-6 < f.minSeconds) || (lengthCheck && !lengthCheck.ok)) {
      lengthOk = false;
      const min = f.minSeconds || Number(lengthCheck?.minimum) || 0;
      problems.push(min ? `The video is ${formatDuration(len)}; the channel needs at least ${formatDuration(min)}` : `The video is too short (${formatDuration(len)})`);
    }
    const chapters = by.get("chapters");
    if (!chapters) problems.push("The video has no chapter headings");
    else if (!chapters.ok) problems.push(`The chapter headings do not match the voice (${chapters.line.replace(/\.$/, "")})`);
  } else {
    const chapters = by.get("chapters");
    if (chapters && !chapters.ok) problems.push(`The chapter headings do not match the voice (${chapters.line.replace(/\.$/, "")})`);
  }

  // Any other red check the build worked out.
  for (const c of f.autoChecks) {
    if (c.ok || OWN_RULES.has(c.key)) continue;
    problems.push(`${CHECK_NAMES[c.key] ?? c.key}: ${c.line.replace(/\.$/, "")}`);
  }

  if (problems.length) return { pass: false, problems };
  const gap = Math.abs((f.durationVideo ?? 0) - (f.durationAudio ?? 0));
  const parts = [
    `Loudness ${db(f.lufs!)} LUFS, peak ${db(f.truePeakDb!)} dB`,
    `picture and sound within ${gap.toFixed(2)} s`,
    `no “Photo missing” cards`,
    `no still over ${STILL_MAX_SECONDS} s`,
  ];
  if (f.kind === "full") {
    parts.push(`length ${formatDuration(f.durationVideo ?? 0)}${f.minSeconds > 0 && lengthOk ? ` (channel needs ${formatDuration(f.minSeconds)})` : ""}`);
    parts.push("chapter headings on time");
  }
  parts.push("every automatic check green");
  return { pass: true, summary: parts.join(", ") };
}

/** The failed try's reason (run page), at most 5 lines. */
export function renderFailureText(kind: RenderKind, problems: string[]): string {
  return `The ${kind === "sample" ? "sample" : "full video"} did not pass the automatic check: ${problemLines(problems).join("; ")}`;
}
