/**
 * The clean transcript for YouTube Auto-sync (step 3, rule 14): pure helpers for the Transcript panel.
 * The worker makes the text and the issues; these re-check an edited text and split it for pasting in parts.
 */

export type TranscriptIssue = { kind: "fixed" | "kept" | "check"; text: string };

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const PLACEHOLDER_RE = /\b(?:TODO|TBD|XXX+)\b|\?\?\?/g;

/** The "check" items for a text (same rules as the worker): web addresses and placeholders. */
export function checkIssues(text: string): TranscriptIssue[] {
  const out: TranscriptIssue[] = [];
  for (const url of text.match(URL_RE) ?? []) out.push({ kind: "check", text: `A web address is in the transcript: ${url.slice(0, 60)}. Check it is spoken like this.` });
  for (const ph of text.match(PLACEHOLDER_RE) ?? []) out.push({ kind: "check", text: `A placeholder is still in the script: ${ph}. Replace it with the real words.` });
  return out;
}

/** After an edit: keep what was fixed or kept, and re-check the text for what is left. */
export function recheckIssues(issues: TranscriptIssue[], text: string): TranscriptIssue[] {
  return [...issues.filter((i) => i.kind !== "check"), ...checkIssues(text)];
}

/** Text clean-up after an edit: one running block, single spaces. */
export function tidyTranscript(text: string): string {
  return text.replace(/\s+/g, " ").replace(/ ([,.!?;:])/g, "$1").trim();
}

/**
 * Three parts of about the same length, split after a sentence end (for pasting into YouTube in chunks).
 * Short texts give fewer parts; a text with no sentence ends is split at spaces.
 */
export function splitInParts(text: string, parts = 3): string[] {
  const t = text.trim();
  if (!t) return [];
  const sentences = t.match(/[^.!?…]+(?:[.!?…]+["'”’)]*|$)\s*/g)?.map((s) => s) ?? [t];
  const units = sentences.length >= parts ? sentences : t.split(/(?<=\s)/);
  if (units.length < parts) return [t];
  const total = t.length;
  const out: string[] = [];
  let cur = "";
  let made = 0;
  for (let k = 0; k < units.length; k++) {
    cur += units[k];
    const left = units.length - k - 1;
    const target = (total * (made + 1)) / parts;
    const soFar = out.join("").length + cur.length;
    if (made < parts - 1 && (soFar >= target || left === parts - 1 - made)) {
      out.push(cur);
      cur = "";
      made++;
    }
  }
  if (cur) out.push(cur);
  return out.map((p) => p.trim()).filter(Boolean);
}

export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/** A safe file name from a video title ("Every Dead Phone" → "every-dead-phone"). */
export function fileStem(title: string): string {
  const s = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return s || "video";
}
