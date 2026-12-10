/**
 * Fact check rules without any wiring (pure, safe for the browser): the summary line, when step 1 may be ticked,
 * pasted lists, applying a fix to the script and finding a line in the voiceover's timings.
 */

export type FactStatus = "unchecked" | "right" | "wrong" | "unclear";

export type FactItem = {
  id: string;
  project_id: string;
  idx: number;
  claim: string;
  script_line: string;
  status: FactStatus;
  finding: string;
  source_urls: string[];
  suggested_line: string;
  applied: boolean;
  old_line: string | null;
  keep_reason: string | null;
  rerecord_needed: boolean;
  checked_by_human: string | null;
  human_note: string | null;
  checked_at: string | null;
};

export const FACT_COLUMNS =
  "id, project_id, idx, claim, script_line, status, finding, source_urls, suggested_line, applied, old_line, keep_reason, rerecord_needed, checked_by_human, human_note, checked_at";

export const STATUS_LABEL: Record<FactStatus, string> = { unchecked: "Not checked", right: "Right", wrong: "Wrong", unclear: "Unclear" };

/** "12 facts to check · 9 right · 2 wrong · 1 unclear" */
export function factSummary(items: Pick<FactItem, "status">[]): string {
  const n = (s: FactStatus) => items.filter((f) => f.status === s).length;
  const head = `${items.length} fact${items.length === 1 ? "" : "s"} to check`;
  const parts = [`${n("right")} right`, `${n("wrong")} wrong`, `${n("unclear")} unclear`];
  const open = n("unchecked");
  return [head, ...parts, ...(open ? [`${open} not checked`] : [])].join(" · ");
}

/** Mark fact check done: nothing "Not checked", and every Wrong fact applied or kept with a reason. */
export function canFinish(items: Pick<FactItem, "status" | "applied" | "keep_reason">[]): { ok: true } | { ok: false; reason: string } {
  if (items.length === 0) return { ok: false, reason: "No facts listed yet. Press 'Find facts in this script' or add them yourself." };
  const open = items.filter((f) => f.status === "unchecked").length;
  if (open) return { ok: false, reason: `${open} fact${open === 1 ? " is" : "s are"} not checked yet.` };
  const wrong = items.filter((f) => f.status === "wrong" && !f.applied && !(f.keep_reason ?? "").trim()).length;
  if (wrong) return { ok: false, reason: `${wrong} wrong fact${wrong === 1 ? " needs" : "s need"} "Apply to script" or "Keeping as is" with a reason.` };
  return { ok: true };
}

/** A pasted list, one fact per line (bullets and numbers are removed). */
export function parseFactList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((l) => l.length >= 3)
    .map((l) => l.slice(0, 2000))
    .slice(0, 100);
}

/** Replaces the first exact copy of `oldLine` in the script. Null when the line is not in the script any more. */
export function applyFix(script: string, oldLine: string, newLine: string): string | null {
  const old = oldLine.trim();
  if (!old || !newLine.trim()) return null;
  const i = script.indexOf(old);
  if (i < 0) return null;
  return script.slice(0, i) + newLine.trim() + script.slice(i + old.length);
}

export function normWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Re-record detection: the wrong line is already spoken when a matched sentence of the accepted voiceover's
 * timings holds the same words (either one contains the other).
 */
export function spokenIn(sentences: { text: string; matched: boolean }[], line: string): boolean {
  const want = normWords(line).join(" ");
  if (want.split(" ").length < 3) return false;
  return sentences.some((s) => {
    if (!s.matched) return false;
    const have = normWords(s.text).join(" ");
    return have.length > 0 && (have.includes(want) || want.includes(have));
  });
}

/** The "What changed" card: old → new for every applied fix. */
export function whatChanged(items: Pick<FactItem, "applied" | "old_line" | "script_line" | "claim">[]): { old: string; new: string }[] {
  return items.filter((f) => f.applied && f.old_line).map((f) => ({ old: f.old_line!, new: f.script_line }));
}

export function changesText(rows: { old: string; new: string }[]): string {
  return rows.map((r, i) => `${i + 1}. "${r.old}" → "${r.new}"`).join("\n");
}
