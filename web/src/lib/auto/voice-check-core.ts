/**
 * Auto video, Phase A2 (pure): the script and voice rules an automatic run checks by itself. No server imports, so
 * the stages and the tests share them.
 *
 * - The script: about the channel's words a minute × the target minutes, at least 3 chapter headings (rule 12).
 * - The voice passes when: length ≥ the channel minimum (when it has one) and within ±25% of the target; no long
 *   silences; no clipping; every paragraph passed the speech check (the Voice Studio pass level, 70% of the words);
 *   the voice matches the script (no changed or missing lines, overall match at least LOW_MATCH).
 * - Problems that sit in one place (a silence, distortion, a changed line, a paragraph that failed the speech check)
 *   name the paragraphs to make again; the rest (length, no match at all) fail with a plain reason.
 */
import { formatDuration } from "@/lib/format";
import { LOW_MATCH, type ClipPoint, type IntakeReport, type LongSilence } from "@/lib/voiceover-core";

/** How far the voice may be from the target length (owner plan A2: ±25%). */
export const LENGTH_TOLERANCE = 0.25;
/** The script's word count may be this far from the target before the try is refused. */
export const SCRIPT_WORDS_LOW = 0.75;
export const SCRIPT_WORDS_HIGH = 1.35;
export const MIN_SCRIPT_CHAPTERS = 3;
/** What an automatic accept is recorded as (owner rule G5 wording). */
export const AUTO_PASSED = "Passed the automatic check";
/** Step 1 when the run does not check facts. */
export const FACT_CHECK_SKIPPED = "Automatic video: fact check not run";

// ---------------------------------------------------------------- script

/** Same heading rule as the worker's aligner: a line starting with # or "Chapter" is a heading, not spoken. */
const HEADING = /^\s*(#{1,6}\s*\S.*|chapter\b.*)$/i;
const PARA_SPLIT = /\n[ \t]*\n+/;

export function isHeading(line: string): boolean {
  return HEADING.test(line) && line.trim().length > 0;
}

/**
 * The words the voice says: headings dropped, paragraphs kept (blank line between them). Paragraph k here is
 * paragraph k in the aligner's timing map, so a changed line can be traced back to the paragraph to make again.
 */
export function spokenScript(script: string): string {
  const paras: string[] = [];
  for (const block of script.replace(/\r\n?/g, "\n").split(PARA_SPLIT)) {
    let lines: string[] = [];
    for (const line of block.split("\n")) {
      if (isHeading(line)) {
        if (lines.length) paras.push(lines.join(" "));
        lines = [];
      } else if (line.trim()) lines.push(line.trim());
    }
    if (lines.length) paras.push(lines.join(" "));
  }
  return paras.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n\n");
}

export function chapterCount(script: string): number {
  return script.split(/\r?\n/).filter((l) => /^\s*#{1,6}\s*\S/.test(l)).length;
}

export function spokenWords(script: string): number {
  return spokenScript(script).split(/\s+/).filter(Boolean).length;
}

export function targetWords(minutes: number, wordsPerMinute: number): number {
  return Math.round(Math.max(1, minutes) * (wordsPerMinute > 0 ? wordsPerMinute : 179));
}

/** Null when the script can be used; otherwise the reason, worded so it also works as the hint for the next try. */
export function scriptProblem(script: string, target: number): string | null {
  const text = script.trim();
  if (!text) return "Claude sent back an empty script";
  const chapters = chapterCount(text);
  if (chapters < MIN_SCRIPT_CHAPTERS) return `The script has ${chapters} chapter heading${chapters === 1 ? "" : "s"}; it needs at least ${MIN_SCRIPT_CHAPTERS}, each on its own line starting with "# "`;
  const words = spokenWords(text);
  if (words < target * SCRIPT_WORDS_LOW) return `The script was ${words.toLocaleString("en-IN")} words; it needs about ${target.toLocaleString("en-IN")}`;
  if (words > target * SCRIPT_WORDS_HIGH) return `The script was ${words.toLocaleString("en-IN")} words; keep it to about ${target.toLocaleString("en-IN")}`;
  return null;
}

// ---------------------------------------------------------------- voice

export type TimedSentence = { i: number; para: number; t0: number; t1: number };
export type ChunkState = { idx: number; paragraph: number; status: string };

export type VoiceFacts = {
  duration: number | null;
  /** Channel minimum in seconds (0 = none). */
  minSeconds: number;
  targetMinutes: number;
  longSilences: LongSilence[];
  clipPoints: ClipPoint[];
  report: Pick<IntakeReport, "aligned" | "alignFailed" | "matchPercent" | "heardPercent" | "unmatchedRuns">;
  sentences: TimedSentence[];
  chunks: ChunkState[];
};

export type VoiceVerdict = { pass: true; summary: string } | { pass: false; problems: string[]; redo: number[] };

/** The paragraph being spoken at `t` seconds (the sentence that covers it), or null. */
export function paragraphAt(t: number, sentences: TimedSentence[]): number | null {
  if (!sentences.length) return null;
  const hit = sentences.find((s) => t >= s.t0 && t < s.t1);
  if (hit) return hit.para;
  return t < sentences[0]!.t0 ? sentences[0]!.para : sentences[sentences.length - 1]!.para;
}

/** The voice chunks that make up these paragraphs (a long paragraph can be made in more than one chunk). */
export function chunksFor(paragraphs: Iterable<number>, chunks: ChunkState[]): number[] {
  const want = new Set(paragraphs);
  return chunks.filter((c) => want.has(c.paragraph)).map((c) => c.idx).sort((a, b) => a - b);
}

function at(list: number[]): string {
  const shown = list.slice(0, 4).map((t) => formatDuration(t));
  return list.length > 4 ? `${shown.join(", ")} and ${list.length - 4} more` : shown.join(", ");
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Length rule alone: null when fine. */
export function lengthProblem(duration: number, minSeconds: number, targetMinutes: number): string | null {
  if (minSeconds > 0 && duration <= minSeconds) return `The voice is ${formatDuration(duration)}; this channel needs more than ${formatDuration(minSeconds)}`;
  const target = Math.max(1, targetMinutes) * 60;
  const lo = target * (1 - LENGTH_TOLERANCE);
  const hi = target * (1 + LENGTH_TOLERANCE);
  if (duration < lo || duration > hi) return `The voice is ${formatDuration(duration)}; the target is ${formatDuration(target)} (${formatDuration(lo)} to ${formatDuration(hi)} is fine)`;
  return null;
}

/**
 * The automatic voice check. Pass → a one-line summary for step 2. Fail → the problems in plain words, and the
 * chunks to make again when every problem sits in a known paragraph (otherwise `redo` is empty: nothing to remake).
 */
export function judgeVoice(f: VoiceFacts): VoiceVerdict {
  const problems: string[] = [];
  let placeable = true;
  const paras = new Set<number>();

  if (f.duration === null) {
    problems.push("The voice length could not be measured");
    placeable = false;
  } else {
    const len = lengthProblem(f.duration, f.minSeconds, f.targetMinutes);
    if (len) {
      problems.push(len);
      placeable = false;
    }
  }

  if (f.longSilences.length) {
    problems.push(`${plural(f.longSilences.length, "long silence")} (at ${at(f.longSilences.map((s) => s.start))})`);
    for (const s of f.longSilences) {
      const p = paragraphAt((s.start + s.end) / 2, f.sentences);
      if (p === null) placeable = false;
      else paras.add(p);
    }
  }

  if (f.clipPoints.length) {
    problems.push(`Distortion (clipping) at ${at(f.clipPoints.map((c) => c.at))}`);
    for (const c of f.clipPoints) {
      const p = paragraphAt(c.at, f.sentences);
      if (p === null) placeable = false;
      else paras.add(p);
    }
  }

  const failedChunks = f.chunks.filter((c) => c.status !== "good");
  if (failedChunks.length) {
    problems.push(`${plural(failedChunks.length, "paragraph")} did not pass the speech check (paragraph ${failedChunks.slice(0, 6).map((c) => c.idx + 1).join(", ")}${failedChunks.length > 6 ? " …" : ""})`);
    for (const c of failedChunks) paras.add(c.paragraph);
  }

  const r = f.report;
  if (r.alignFailed) {
    problems.push("The voice could not be matched to the script");
    placeable = false;
  } else if (!r.aligned) {
    problems.push("The voice has not been matched to the script yet");
    placeable = false;
  } else {
    const match = typeof r.matchPercent === "number" ? r.matchPercent : null;
    if (match !== null && match < LOW_MATCH) {
      problems.push(`Only ${Math.round(match)}% of the words match the script`);
      placeable = false;
    }
    const runs = Array.isArray(r.unmatchedRuns) ? r.unmatchedRuns : [];
    if (runs.length) {
      problems.push(`${plural(runs.length, "line")} changed or missing (at ${at(runs.map((x) => x.t0))})`);
      for (const run of runs) {
        const ps = (run.sentences ?? []).map((i) => f.sentences.find((s) => s.i === i)?.para).filter((p): p is number => typeof p === "number");
        if (ps.length) ps.forEach((p) => paras.add(p));
        else {
          const p = paragraphAt(run.t0, f.sentences);
          if (p === null) placeable = false;
          else paras.add(p);
        }
      }
    }
  }

  if (!problems.length) {
    const heard = typeof r.heardPercent === "number" ? `, ${Math.round(r.heardPercent)}% of the script heard` : "";
    return { pass: true, summary: `Voice is ${formatDuration(f.duration ?? 0)} (target ${formatDuration(Math.max(1, f.targetMinutes) * 60)}), no long silences, no distortion${heard}` };
  }
  const redo = placeable ? chunksFor(paras, f.chunks) : [];
  return { pass: false, problems, redo };
}

/** The one-line failure for the run (also the hint for the next try). */
export function verdictLine(v: Extract<VoiceVerdict, { pass: false }>): string {
  const base = v.problems.join("; ");
  return v.redo.length ? `${base}. Making ${plural(v.redo.length, "paragraph")} again` : base;
}
