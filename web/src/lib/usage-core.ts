/**
 * Usage page logic (Phase 17), without any wiring so it can be tested on a seeded ledger.
 * All money comes from studio.cost_ledger rows (reserved + final count; released never counts), grouped by the
 * IST calendar month. Modal is information only until the month's estimate passes the free credit (A17.1).
 */
import { computeBudgetStatus, type BudgetLevel } from "@/lib/budget-status";
import { jobTypeDef } from "@/lib/job-types";

export type LedgerRow = {
  id: string;
  meter: "paid" | "claude" | "modal";
  provider: string;
  action: string;
  project_id: string | null;
  job_id?: string | null;
  units: number | string | null;
  unit_label: string | null;
  amount_usd: number | string | null;
  amount_inr: number | string;
  status: "reserved" | "final" | "released";
  note?: string | null;
  created_by: string | null;
  created_at: string;
};

export type UsageSettings = {
  budget_cap_inr: number;
  budget_warn_percent: number;
  usd_inr_rate: number;
  claude_cap_usd: number;
  modal_free_credit_usd: number;
  egress_warn_gb: number;
  egress_stop_warn_gb: number;
  supabase_egress_quota_gb: number;
};

const IST_MS = 5.5 * 3600_000;
/** Supabase bills data out in decimal gigabytes. */
const GB = 1e9;

// ---------------------------------------------------------------- months

/** "2026-12" for the IST month a moment falls in. */
export function istMonthKey(d: Date = new Date()): string {
  const ist = new Date(d.getTime() + IST_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function isMonthKey(s: unknown): s is string {
  return typeof s === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(s);
}

/** Start (inclusive) and end (exclusive) of an IST month, as UTC instants. */
export function monthRange(key: string): { start: Date; end: Date } {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1) - IST_MS), end: new Date(Date.UTC(y, m, 1) - IST_MS) };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 2026" */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return `${MONTHS[m - 1]} ${y}`;
}

/** The last `count` months, newest first, for the month picker. */
export function recentMonths(now: Date = new Date(), count = 6): string[] {
  const ist = new Date(now.getTime() + IST_MS);
  const out: string[] = [];
  for (let k = 0; k < count; k++) {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - k, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/** Linear month-end projection from the days elapsed (past months: what was spent). */
export function monthEndPace(spent: number, key: string, now: Date = new Date()): number {
  const { start, end } = monthRange(key);
  if (now >= end) return spent;
  if (now <= start) return 0;
  const elapsed = (now.getTime() - start.getTime()) / 86_400_000;
  const total = (end.getTime() - start.getTime()) / 86_400_000;
  if (elapsed < 1) return spent; // too early in the month to project
  return Math.round((spent / elapsed) * total * 100) / 100;
}

// ---------------------------------------------------------------- categories

export type PaidKind = "ai_clips" | "ai_pictures" | "sarvam" | "google_voice" | "elevenlabs" | "music" | "modal_overflow" | "other";
export const PAID_LABELS: Record<PaidKind, string> = {
  ai_clips: "AI clips",
  ai_pictures: "AI pictures",
  sarvam: "Sarvam",
  google_voice: "Google voice",
  elevenlabs: "ElevenLabs",
  music: "Music",
  modal_overflow: "Worker over free credit",
  other: "Other",
};
/** The split always shows these six, even at ₹0 (the plan's line); the last two only when used. */
export const PAID_ALWAYS: PaidKind[] = ["ai_clips", "ai_pictures", "sarvam", "google_voice", "elevenlabs", "music"];

export function paidKind(r: Pick<LedgerRow, "provider" | "action">): PaidKind {
  const p = r.provider;
  const a = r.action;
  if (p === "runpod") return a.includes("image") || a.includes("picture") ? "ai_pictures" : "ai_clips";
  if (p === "sarvam") return "sarvam";
  if (p === "google_chirp") return "google_voice";
  if (p === "elevenlabs") return a.includes("music") ? "music" : "elevenlabs";
  if (p === "modal") return "modal_overflow";
  return "other";
}

export type ClaudeKind = "research" | "fact_check" | "scene_plans" | "suggestions";
export const CLAUDE_LABELS: Record<ClaudeKind, string> = { research: "Research", fact_check: "Fact check", scene_plans: "Scene plans", suggestions: "Suggestions" };

export function claudeKind(action: string): ClaudeKind {
  const a = action.toLowerCase();
  if (a.includes("fact")) return "fact_check";
  if (a.includes("scene")) return "scene_plans";
  if (/angles|script_part|auto_script|research|transcripts|similarity/.test(a)) return "research";
  return "suggestions";
}

export type ServiceKey = "runpod" | "sarvam" | "google_chirp" | "elevenlabs" | "anthropic" | "modal" | "other";
export const SERVICE_LABELS: Record<ServiceKey, string> = {
  runpod: "RunPod",
  sarvam: "Sarvam",
  google_chirp: "Google voice",
  elevenlabs: "ElevenLabs",
  anthropic: "Claude",
  modal: "Worker (Modal)",
  other: "Other",
};
export function serviceOf(provider: string): ServiceKey {
  return (provider in SERVICE_LABELS ? provider : "other") as ServiceKey;
}

// ---------------------------------------------------------------- meters

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const counts = (r: LedgerRow) => r.status === "reserved" || r.status === "final";
const r2 = (n: number) => Math.round(n * 100) / 100;

export type PaidMeter = {
  spentInr: number;
  capInr: number;
  level: BudgetLevel;
  percent: number;
  split: { kind: PaidKind; label: string; inr: number }[];
  paceInr: number;
};

export type ClaudeMeterUsage = {
  spentInr: number;
  spentUsd: number;
  capUsd: number;
  level: BudgetLevel;
  percent: number;
  split: { kind: ClaudeKind; label: string; usd: number; inr: number }[];
};

export type ModalMeterUsage = {
  usedUsd: number;
  freeUsd: number;
  overUsd: number;
  cpuMinutes: number;
  gpuMinutes: number;
  /** amber once the estimate passes the free credit (the extra is added to Paid services). */
  level: "ok" | "warn";
};

export type GoogleChars = { used: number; free: number };

export type Egress = { bytes: number; quotaGb: number; warnGb: number; stopWarnGb: number; level: "ok" | "warn" | "high" };

export type PerVideo = { projectId: string; title: string; paidInr: number; claudeInr: number; modalMinutes: number };

export function paidMeter(rows: LedgerRow[], s: UsageSettings, key: string, now: Date = new Date()): PaidMeter {
  const paid = rows.filter((r) => r.meter === "paid" && counts(r));
  const spentInr = r2(paid.reduce((t, r) => t + num(r.amount_inr), 0));
  const by = new Map<PaidKind, number>();
  for (const r of paid) by.set(paidKind(r), (by.get(paidKind(r)) ?? 0) + num(r.amount_inr));
  const kinds = [...PAID_ALWAYS, ...(["modal_overflow", "other"] as PaidKind[]).filter((k) => (by.get(k) ?? 0) > 0)];
  const status = computeBudgetStatus(spentInr, s.budget_cap_inr, s.budget_warn_percent);
  return {
    spentInr,
    capInr: s.budget_cap_inr,
    ...status,
    split: kinds.map((kind) => ({ kind, label: PAID_LABELS[kind], inr: r2(by.get(kind) ?? 0) })),
    paceInr: monthEndPace(spentInr, key, now),
  };
}

export function claudeMeterUsage(rows: LedgerRow[], s: UsageSettings): ClaudeMeterUsage {
  const claude = rows.filter((r) => r.meter === "claude" && counts(r));
  const rate = s.usd_inr_rate > 0 ? s.usd_inr_rate : 95;
  const spentInr = r2(claude.reduce((t, r) => t + num(r.amount_inr), 0));
  const usdOf = (r: LedgerRow) => (r.amount_usd !== null && r.amount_usd !== undefined ? num(r.amount_usd) : num(r.amount_inr) / rate);
  const spentUsd = Math.round(claude.reduce((t, r) => t + usdOf(r), 0) * 100) / 100;
  const capInr = s.claude_cap_usd * rate;
  const by = new Map<ClaudeKind, { usd: number; inr: number }>();
  for (const r of claude) {
    const k = claudeKind(r.action);
    const cur = by.get(k) ?? { usd: 0, inr: 0 };
    by.set(k, { usd: cur.usd + usdOf(r), inr: cur.inr + num(r.amount_inr) });
  }
  return {
    spentInr,
    spentUsd,
    capUsd: s.claude_cap_usd,
    ...computeBudgetStatus(spentInr, capInr, s.budget_warn_percent),
    split: (Object.keys(CLAUDE_LABELS) as ClaudeKind[]).map((kind) => ({ kind, label: CLAUDE_LABELS[kind], usd: Math.round((by.get(kind)?.usd ?? 0) * 100) / 100, inr: r2(by.get(kind)?.inr ?? 0) })),
  };
}

/** Compute pool of a ledger row's job type (the modal meter's action is the job type). */
function computeOf(action: string): "cpu" | "gpu" {
  return jobTypeDef(action)?.compute ?? "cpu";
}

export function modalMeterUsage(rows: LedgerRow[], s: UsageSettings): ModalMeterUsage {
  const modal = rows.filter((r) => r.meter === "modal" && counts(r));
  const rate = s.usd_inr_rate > 0 ? s.usd_inr_rate : 95;
  const usedUsd = Math.round(modal.reduce((t, r) => t + (r.amount_usd !== null && r.amount_usd !== undefined ? num(r.amount_usd) : num(r.amount_inr) / rate), 0) * 100) / 100;
  let cpu = 0;
  let gpu = 0;
  for (const r of modal) {
    const secs = r.unit_label === "seconds" ? num(r.units) : 0;
    if (computeOf(r.action) === "gpu") gpu += secs;
    else cpu += secs;
  }
  const overUsd = Math.max(0, Math.round((usedUsd - s.modal_free_credit_usd) * 100) / 100);
  return { usedUsd, freeUsd: s.modal_free_credit_usd, overUsd, cpuMinutes: Math.round(cpu / 6) / 10, gpuMinutes: Math.round(gpu / 6) / 10, level: overUsd > 0 ? "warn" : "ok" };
}

export function googleChars(rows: LedgerRow[], freeChars: number): GoogleChars {
  const used = rows.filter((r) => r.meter === "paid" && r.provider === "google_chirp" && counts(r)).reduce((t, r) => t + num(r.units), 0);
  return { used: Math.round(used), free: freeChars };
}

export function egress(bytes: number, s: UsageSettings): Egress {
  const gb = bytes / GB;
  const level = gb >= s.egress_stop_warn_gb ? "high" : gb >= s.egress_warn_gb ? "warn" : "ok";
  return { bytes, quotaGb: s.supabase_egress_quota_gb, warnGb: s.egress_warn_gb, stopWarnGb: s.egress_stop_warn_gb, level };
}

export function perVideo(rows: LedgerRow[], titles: Map<string, string>): { rows: PerVideo[]; averagePaidInr: number; averageClaudeInr: number } {
  const by = new Map<string, PerVideo>();
  for (const r of rows) {
    if (!r.project_id || !counts(r)) continue;
    const v = by.get(r.project_id) ?? { projectId: r.project_id, title: titles.get(r.project_id) ?? "A deleted video", paidInr: 0, claudeInr: 0, modalMinutes: 0 };
    if (r.meter === "paid") v.paidInr += num(r.amount_inr);
    else if (r.meter === "claude") v.claudeInr += num(r.amount_inr);
    else if (r.unit_label === "seconds") v.modalMinutes += num(r.units) / 60;
    by.set(r.project_id, v);
  }
  const list = [...by.values()]
    .map((v) => ({ ...v, paidInr: r2(v.paidInr), claudeInr: r2(v.claudeInr), modalMinutes: Math.round(v.modalMinutes * 10) / 10 }))
    .sort((a, b) => b.paidInr + b.claudeInr - (a.paidInr + a.claudeInr) || a.title.localeCompare(b.title));
  const n = list.length || 1;
  return { rows: list, averagePaidInr: r2(list.reduce((t, v) => t + v.paidInr, 0) / n), averageClaudeInr: r2(list.reduce((t, v) => t + v.claudeInr, 0) / n) };
}

// ---------------------------------------------------------------- activity list and CSV

export type ActivityRow = {
  id: string;
  at: string;
  who: string;
  what: string;
  meter: "paid" | "claude" | "modal";
  service: ServiceKey;
  serviceLabel: string;
  units: string;
  inr: number;
  usd: number | null;
  status: "Reserved" | "Final" | "Released";
  projectId: string | null;
  projectTitle: string | null;
  memberId: string | null;
};

/** Plain words for a ledger action ("AI clip for 'Dead Phone Carriers'"). Never shows the internal job name. */
const ACTION_WORDS: [RegExp, string][] = [
  [/runpod\.video|ai\.clip/, "AI clip"],
  [/runpod\.image|ai\.picture/, "AI picture"],
  [/music/, "AI music"],
  [/voice\.generate/, "Voiceover"],
  [/voice\.redo_chunk/, "One paragraph made again"],
  [/voice\.preview/, "Voice preview"],
  [/voice\.key_test|key_test/, "Key test"],
  [/edit\.revoice/, "Line re-voiced"],
  [/shorts_pick/, "Shorts picked by Claude"],
  [/scene_redo/, "One scene planned again"],
  [/scene_plan/, "Scene plan"],
  [/fact_check/, "Fact check"],
  [/fact_list/, "Facts to check"],
  [/angles/, "Research angles"],
  [/titles/, "Title ideas"],
  [/script_part/, "Script draft"],
  [/rewrite_line/, "Line rewrite"],
  [/description_bits/, "Description, tags and pinned comment"],
  [/modal\.overflow|overflow/, "Worker time over the free credit"],
];

export function actionWords(action: string): string {
  for (const [re, words] of ACTION_WORDS) if (re.test(action)) return words;
  return "Paid action";
}

const UNIT_WORDS: Record<string, [string, string]> = {
  character: ["character", "characters"],
  characters: ["character", "characters"],
  second: ["s", "s"],
  seconds: ["s", "s"],
  s: ["s", "s"],
  picture: ["picture", "pictures"],
  pictures: ["picture", "pictures"],
  minute: ["min", "min"],
  minutes: ["min", "min"],
  tokens: ["token", "tokens"],
};

export function unitsText(units: unknown, label: string | null): string {
  const n = Number(units);
  if (units === null || units === undefined || !Number.isFinite(n)) return "—";
  const grouped = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(n);
  const w = label ? (UNIT_WORDS[label] ?? [label, label]) : null;
  if (!w) return grouped;
  return w[0] === "s" || w[0] === "min" ? `${grouped} ${w[0]}` : `${grouped} ${n === 1 ? w[0] : w[1]}`;
}

export function toActivity(r: LedgerRow, names: { members: Map<string, string>; projects: Map<string, string> }): ActivityRow {
  const title = r.project_id ? (names.projects.get(r.project_id) ?? null) : null;
  const words = actionWords(r.action);
  return {
    id: r.id,
    at: r.created_at,
    who: r.created_by ? (names.members.get(r.created_by) ?? "A removed member") : "The studio",
    what: title ? `${words} for “${title}”` : words,
    meter: r.meter,
    service: serviceOf(r.provider),
    serviceLabel: SERVICE_LABELS[serviceOf(r.provider)],
    units: unitsText(r.units, r.unit_label),
    inr: r2(num(r.amount_inr)),
    usd: r.amount_usd === null || r.amount_usd === undefined ? null : num(r.amount_usd),
    status: r.status === "final" ? "Final" : r.status === "released" ? "Released" : "Reserved",
    projectId: r.project_id,
    projectTitle: title,
    memberId: r.created_by,
  };
}

export type ActivityFilter = { meter?: string; service?: string; project?: string; member?: string };

export function filterActivity(rows: ActivityRow[], f: ActivityFilter): ActivityRow[] {
  return rows.filter(
    (r) =>
      (!f.meter || r.meter === f.meter) && (!f.service || r.service === f.service) && (!f.project || r.projectId === f.project) && (!f.member || r.memberId === f.member),
  );
}

function csvCell(v: string): string {
  // Spreadsheet formula injection guard: a cell starting with = + - @ is read as text.
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The "Download CSV" file: dates DD/MM/YYYY, times IST, ₹ amounts with two decimals. */
export function activityCsv(rows: ActivityRow[], fmt: { date(d: string): string; time(d: string): string }): string {
  const head = ["Date", "Time (IST)", "Who", "What", "Meter", "Service", "Units", "Amount (INR)", "Amount (USD)", "Status"];
  const meterWords = { paid: "Paid services", claude: "Claude credit", modal: "Worker free credit" } as const;
  const lines = rows.map((r) =>
    [fmt.date(r.at), fmt.time(r.at), r.who, r.what, meterWords[r.meter], r.serviceLabel, r.units, r.inr.toFixed(2), r.usd === null ? "" : r.usd.toFixed(4), r.status].map(csvCell).join(","),
  );
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- cleanup helpers

export const STALE_RESERVATION_MS = 2 * 3600_000;

export type ReservationJob = { id: string; ledger_id: string | null; status: string; last_heard_at: string | null; started_at: string | null; created_at: string };

export type StaleReservations = {
  /** No job holds it, or its job failed / was cancelled: the money goes back. */
  release: string[];
  /** Its job finished (done) but the cost was never recorded: kept as spent at the reserved amount (rule 4). */
  settle: string[];
  /** Its job is still queued/running but silent for 2 hours: the job is timed out first (that path settles or releases). */
  timeOutJobs: string[];
};

/**
 * Reservations older than 2 hours that are still "reserved". Money is never handed back for a job that may have spent
 * it: a finished job's reservation is settled, and a silent job is marked failed before anything is released.
 * A reservation whose job is still running and talking is kept.
 */
export function staleReservations(rows: Pick<LedgerRow, "id" | "status" | "created_at">[], jobs: ReservationJob[], now: Date = new Date()): StaleReservations {
  const byLedger = new Map(jobs.filter((j) => j.ledger_id).map((j) => [j.ledger_id as string, j]));
  const out: StaleReservations = { release: [], settle: [], timeOutJobs: [] };
  for (const r of rows) {
    if (r.status !== "reserved") continue;
    if (now.getTime() - new Date(r.created_at).getTime() < STALE_RESERVATION_MS) continue;
    const job = byLedger.get(r.id);
    if (!job) {
      out.release.push(r.id);
      continue;
    }
    if (job.status === "done") {
      out.settle.push(r.id);
      continue;
    }
    if (job.status === "queued" || job.status === "running") {
      const heard = new Date(job.last_heard_at ?? job.started_at ?? job.created_at).getTime();
      if (now.getTime() - heard >= STALE_RESERVATION_MS) out.timeOutJobs.push(job.id);
      continue;
    }
    out.release.push(r.id);
  }
  return out;
}

/** Modal over the free credit: how much more ₹ to write today so the Paid services meter covers it (once a day). */
export function modalOverflowDue(modalUsedUsd: number, freeUsd: number, alreadyChargedUsd: number, rate: number): { usd: number; inr: number } | null {
  const over = Math.max(0, modalUsedUsd - freeUsd);
  const due = Math.round((over - alreadyChargedUsd) * 10000) / 10000;
  if (due < 0.01) return null;
  return { usd: due, inr: Math.round(due * rate * 100) / 100 };
}
