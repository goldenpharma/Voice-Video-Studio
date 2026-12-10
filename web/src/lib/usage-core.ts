/**
 * Usage page numbers (Phase 17), without wiring so they can be tested on a seeded ledger.
 * Every figure comes from studio.cost_ledger (paid, claude, modal), the media_files sizes, the transfer log and the
 * YouTube daily counter. Modal, Supabase and YouTube numbers are the app's own estimates, not real bills.
 */
import { computeBudgetStatus, type BudgetLevel } from "@/lib/budget-status";
import { quotaDay, QUOTA, type QuotaState } from "@/lib/youtube-core";

export type LedgerMeter = "paid" | "claude" | "modal";
export type LedgerStatus = "reserved" | "final" | "released";

export type LedgerRow = {
  id: string;
  meter: LedgerMeter;
  provider: string;
  action: string;
  project_id: string | null;
  job_id: string | null;
  units: number | string | null;
  unit_label: string | null;
  amount_usd: number | string | null;
  amount_inr: number | string;
  status: LedgerStatus;
  note: string | null;
  created_by: string | null;
  created_at: string;
};

const IST_MS = 5.5 * 3600_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export type MonthRange = { key: string; label: string; start: Date; end: Date };

/** "2026-12" for the IST month that `now` falls in. */
export function monthKeyOf(now: Date): string {
  const ist = new Date(now.getTime() + IST_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The IST calendar month as UTC instants [start, end). A bad key falls back to the current month. */
export function istMonthRange(key: string | null | undefined, now: Date = new Date()): MonthRange {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key ?? "");
  const k = m ? key! : monthKeyOf(now);
  const [y, mo] = k.split("-").map(Number) as [number, number];
  const start = new Date(Date.UTC(y, mo - 1, 1) - IST_MS);
  const end = new Date(Date.UTC(y, mo, 1) - IST_MS);
  return { key: k, label: `${MONTHS[mo - 1]} ${y}`, start, end };
}

/** This month and the 11 before it, newest first, for the month picker. */
export function monthOptions(now: Date = new Date(), count = 12): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  const ist = new Date(now.getTime() + IST_MS);
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({ key, label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` });
  }
  return out;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Reserved and final rows count; released rows gave the money back. */
export function counts(r: Pick<LedgerRow, "status">): boolean {
  return r.status === "reserved" || r.status === "final";
}

export function sumInr(rows: LedgerRow[]): number {
  return Math.round(rows.filter(counts).reduce((s, r) => s + num(r.amount_inr), 0) * 100) / 100;
}

function usdOf(r: LedgerRow, rate: number): number {
  const usd = num(r.amount_usd);
  if (usd > 0) return usd;
  return rate > 0 ? num(r.amount_inr) / rate : 0;
}

// ---------------------------------------------------------------- groups

export const PAID_GROUPS = [
  { key: "clips", label: "AI clips" },
  { key: "pictures", label: "AI pictures" },
  { key: "sarvam", label: "Sarvam" },
  { key: "google", label: "Google voice" },
  { key: "elevenlabs", label: "ElevenLabs" },
  { key: "music", label: "Music" },
  { key: "worker", label: "Worker over free credit" },
] as const;
export type PaidGroup = (typeof PAID_GROUPS)[number]["key"];

export function paidGroup(r: Pick<LedgerRow, "provider" | "action">): PaidGroup {
  const p = r.provider;
  const a = r.action;
  if (p === "runpod") return a.includes("image") || a.includes("picture") ? "pictures" : "clips";
  if (p === "sarvam") return "sarvam";
  if (p === "google_chirp" || p === "google") return "google";
  if (p === "modal") return "worker";
  if (a.includes("music")) return "music";
  return "elevenlabs";
}

export const CLAUDE_GROUPS = [
  { key: "research", label: "Research" },
  { key: "facts", label: "Fact check" },
  { key: "scenes", label: "Scene plans" },
  { key: "suggestions", label: "Suggestions" },
] as const;
export type ClaudeGroup = (typeof CLAUDE_GROUPS)[number]["key"];

export function claudeGroup(action: string): ClaudeGroup {
  if (action.includes("fact")) return "facts";
  if (action.includes("scene")) return "scenes";
  if (/angles|script_part|rewrite_line|research|key_test/.test(action)) return "research";
  if (action === "llm.titles") return "research";
  return "suggestions";
}

function splitBy<K extends string>(rows: LedgerRow[], groups: readonly { key: K; label: string }[], of: (r: LedgerRow) => K, value: (r: LedgerRow) => number) {
  const totals = new Map<K, number>(groups.map((g) => [g.key, 0]));
  for (const r of rows.filter(counts)) totals.set(of(r), (totals.get(of(r)) ?? 0) + value(r));
  return groups.map((g) => ({ key: g.key, label: g.label, amount: Math.round((totals.get(g.key) ?? 0) * 100) / 100 }));
}

// ---------------------------------------------------------------- pace

/** Linear month-end projection from the days elapsed (IST). Past months return what was spent. */
export function monthEndPace(spent: number, range: MonthRange, now: Date): number {
  const total = range.end.getTime() - range.start.getTime();
  const elapsed = Math.min(total, Math.max(0, now.getTime() - range.start.getTime()));
  if (elapsed >= total) return Math.round(spent * 100) / 100;
  const days = Math.max(1, elapsed / 86_400_000);
  return Math.round(((spent / days) * (total / 86_400_000)) * 100) / 100;
}

// ---------------------------------------------------------------- meters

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

export type PaidCard = { spentInr: number; capInr: number; level: BudgetLevel; percent: number; split: { key: PaidGroup; label: string; amount: number }[]; paceInr: number };

export function paidCard(rows: LedgerRow[], s: UsageSettings, range: MonthRange, now: Date): PaidCard {
  const paid = rows.filter((r) => r.meter === "paid");
  const spentInr = sumInr(paid);
  const st = computeBudgetStatus(spentInr, s.budget_cap_inr, s.budget_warn_percent);
  return { spentInr, capInr: s.budget_cap_inr, ...st, split: splitBy(paid, PAID_GROUPS, paidGroup, (r) => num(r.amount_inr)), paceInr: monthEndPace(spentInr, range, now) };
}

export type ClaudeCard = { spentUsd: number; spentInr: number; capUsd: number; level: BudgetLevel; percent: number; split: { key: ClaudeGroup; label: string; amount: number }[] };

export function claudeCard(rows: LedgerRow[], s: UsageSettings): ClaudeCard {
  const c = rows.filter((r) => r.meter === "claude");
  const spentInr = sumInr(c);
  const rate = s.usd_inr_rate > 0 ? s.usd_inr_rate : 95;
  const st = computeBudgetStatus(spentInr, s.claude_cap_usd * rate, s.budget_warn_percent);
  const spentUsd = Math.round(c.filter(counts).reduce((t, r) => t + usdOf(r, rate), 0) * 100) / 100;
  return { spentUsd, spentInr, capUsd: s.claude_cap_usd, ...st, split: splitBy(c, CLAUDE_GROUPS, (r) => claudeGroup(r.action), (r) => usdOf(r, rate)) };
}

export type ModalCard = { usedUsd: number; freeUsd: number; overUsd: number; cpuMinutes: number; gpuMinutes: number; level: "ok" | "warn" };

/** Modal free credit (information only, A17.1); `computeOf` says whether a job ran on the CPU or the GPU. */
export function modalCard(rows: LedgerRow[], s: UsageSettings, computeOf: (jobId: string | null) => "cpu" | "gpu" | null): ModalCard {
  const m = rows.filter((r) => r.meter === "modal" && counts(r));
  const rate = s.usd_inr_rate > 0 ? s.usd_inr_rate : 95;
  const usedUsd = Math.round(m.reduce((t, r) => t + usdOf(r, rate), 0) * 100) / 100;
  let cpu = 0;
  let gpu = 0;
  for (const r of m) {
    const secs = r.unit_label === "seconds" ? num(r.units) : 0;
    if (computeOf(r.job_id) === "gpu") gpu += secs;
    else cpu += secs;
  }
  const overUsd = Math.max(0, Math.round((usedUsd - s.modal_free_credit_usd) * 100) / 100);
  return { usedUsd, freeUsd: s.modal_free_credit_usd, overUsd, cpuMinutes: Math.round(cpu / 60), gpuMinutes: Math.round(gpu / 60), level: overUsd > 0 ? "warn" : "ok" };
}

/** Google Chirp characters used this month (the ledger's units) against the free characters. */
export function googleChars(rows: LedgerRow[], freeChars: number): { used: number; free: number } {
  const used = rows.filter((r) => r.meter === "paid" && (r.provider === "google_chirp" || r.provider === "google") && counts(r)).reduce((t, r) => t + num(r.units), 0);
  return { used: Math.round(used), free: freeChars };
}

/** YouTube units used today (the counter resets at midnight Pacific time). */
export function youtubeToday(q: QuotaState | null | undefined, now: Date): { used: number; daily: number } {
  const used = q && q.day === quotaDay(now) ? Math.max(0, q.used) : 0;
  return { used, daily: QUOTA.daily };
}

export const GB = 1024 ** 3;

export type FilesCard = { storedBytes: number; sentBytes: number; sentGb: number; quotaGb: number; level: "ok" | "warn" | "stop"; tip: string | null };

export function filesCard(storedBytes: number, sentBytes: number, s: UsageSettings): FilesCard {
  const sentGb = Math.round((sentBytes / GB) * 10) / 10;
  const level = sentGb >= s.egress_stop_warn_gb ? "stop" : sentGb >= s.egress_warn_gb ? "warn" : "ok";
  return {
    storedBytes,
    sentBytes,
    sentGb,
    quotaGb: s.supabase_egress_quota_gb,
    level,
    tip: level === "ok" ? null : "Download finished videos once, and avoid replaying full videos many times.",
  };
}

// ---------------------------------------------------------------- per video

export type PerVideoRow = { projectId: string; title: string; paidInr: number; claudeInr: number; modalMinutes: number };

export function perVideo(rows: LedgerRow[], titles: Map<string, string>): { rows: PerVideoRow[]; averageInr: number } {
  const by = new Map<string, PerVideoRow>();
  for (const r of rows.filter(counts)) {
    if (!r.project_id) continue;
    const row = by.get(r.project_id) ?? { projectId: r.project_id, title: titles.get(r.project_id) ?? "A deleted video", paidInr: 0, claudeInr: 0, modalMinutes: 0 };
    if (r.meter === "paid") row.paidInr += num(r.amount_inr);
    else if (r.meter === "claude") row.claudeInr += num(r.amount_inr);
    else if (r.unit_label === "seconds") row.modalMinutes += num(r.units) / 60;
    by.set(r.project_id, row);
  }
  const list = [...by.values()]
    .map((r) => ({ ...r, paidInr: Math.round(r.paidInr * 100) / 100, claudeInr: Math.round(r.claudeInr * 100) / 100, modalMinutes: Math.round(r.modalMinutes) }))
    .sort((a, b) => b.paidInr + b.claudeInr - (a.paidInr + a.claudeInr) || a.title.localeCompare(b.title));
  const averageInr = list.length ? Math.round((list.reduce((t, r) => t + r.paidInr + r.claudeInr, 0) / list.length) * 100) / 100 : 0;
  return { rows: list, averageInr };
}

// ---------------------------------------------------------------- activity

export const SERVICE_LABELS: Record<string, string> = {
  runpod: "RunPod",
  sarvam: "Sarvam",
  google_chirp: "Google voice",
  google: "Google voice",
  elevenlabs: "ElevenLabs",
  anthropic: "Claude",
  modal: "Worker (Modal)",
};

const STATUS_LABELS: Record<LedgerStatus, string> = { reserved: "Reserved", final: "Final", released: "Released" };

/** Plain words for what was paid for (never a job name). */
export function whatLabel(r: Pick<LedgerRow, "meter" | "provider" | "action">, projectTitle: string | null): string {
  const of = projectTitle ? ` for '${projectTitle}'` : "";
  if (r.provider === "modal" && r.action === "modal.overflow") return "Worker time over the free credit";
  if (r.meter === "claude") {
    const g = claudeGroup(r.action);
    return { research: "Claude research", facts: "Claude fact check", scenes: "Claude scene plan", suggestions: "Claude suggestions" }[g] + of;
  }
  const g = paidGroup(r);
  const label = { clips: "AI clip", pictures: "AI picture", sarvam: "Tamil voice", google: "Google voice", elevenlabs: "ElevenLabs voice", music: "AI music", worker: "Worker time" }[g];
  return `${label}${of}`;
}

export type ActivityRow = {
  id: string;
  at: string;
  who: string;
  what: string;
  service: string;
  meter: LedgerMeter;
  units: string;
  amountInr: number;
  amountUsd: number | null;
  status: string;
  projectId: string | null;
  memberId: string | null;
};

export type ActivityFilter = { meter?: string; service?: string; project?: string; person?: string };

function unitsText(r: LedgerRow): string {
  const u = num(r.units);
  if (!r.units || u <= 0) return "";
  const label = r.unit_label ?? "";
  if (label.startsWith("second")) return `${Math.round(u * 10) / 10} s`;
  if (label.startsWith("char")) return `${new Intl.NumberFormat("en-IN").format(Math.round(u))} characters`;
  return `${new Intl.NumberFormat("en-IN").format(Math.round(u * 100) / 100)} ${label}`.trim();
}

/** Every paid action (paid and Claude meters; Modal free-credit rows are information only and not listed). */
export function activity(rows: LedgerRow[], names: { member: Map<string, string>; project: Map<string, string> }, f: ActivityFilter = {}): ActivityRow[] {
  return rows
    .filter((r) => r.meter !== "modal")
    .filter((r) => !f.meter || r.meter === f.meter)
    .filter((r) => !f.service || r.provider === f.service)
    .filter((r) => !f.project || r.project_id === f.project)
    .filter((r) => !f.person || r.created_by === f.person)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    .map((r) => {
      const title = r.project_id ? (names.project.get(r.project_id) ?? null) : null;
      const usd = num(r.amount_usd);
      return {
        id: r.id,
        at: r.created_at,
        who: r.created_by ? (names.member.get(r.created_by) ?? "A former member") : "The studio",
        what: whatLabel(r, title),
        service: SERVICE_LABELS[r.provider] ?? "Other",
        meter: r.meter,
        units: unitsText(r),
        amountInr: Math.round(num(r.amount_inr) * 100) / 100,
        amountUsd: usd > 0 ? Math.round(usd * 10000) / 10000 : null,
        status: STATUS_LABELS[r.status] ?? r.status,
        projectId: r.project_id,
        memberId: r.created_by,
      };
    });
}

function csvCell(v: string | number | null): string {
  const s = v === null ? "" : String(v);
  // Spreadsheet formula injection guard, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** CSV for "Download CSV": dates DD/MM/YYYY and times in IST, amounts as plain numbers. */
export function activityCsv(rows: ActivityRow[], fmt: { date: (iso: string) => string; time: (iso: string) => string }): string {
  const head = ["Date", "Time (IST)", "Who", "What", "Service", "Units", "Amount (INR)", "Amount (USD)", "Status"];
  const lines = rows.map((r) => [fmt.date(r.at), fmt.time(r.at), r.who, r.what, r.service, r.units, r.amountInr, r.amountUsd, r.status].map(csvCell).join(","));
  return [head.map(csvCell).join(","), ...lines].join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- upkeep (hourly cleanup)

/** IST calendar day "2026-12-09". */
export function istDay(now: Date): string {
  return new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);
}

/**
 * Modal use past the free credit (A17.1): what is still to be written to the paid meter this month, so the ₹1,000 cap
 * covers it. `alreadyUsd` is the month's overflow rows written so far. Null when nothing new is over.
 */
export function modalOverflowDue(monthModalUsd: number, freeUsd: number, alreadyUsd: number, rate: number): { usd: number; inr: number } | null {
  const over = Math.max(0, monthModalUsd - freeUsd) - Math.max(0, alreadyUsd);
  if (over < 0.01) return null;
  const usd = Math.round(over * 10000) / 10000;
  return { usd, inr: Math.round(usd * (rate > 0 ? rate : 95) * 100) / 100 };
}

export const STALE_RESERVATION_MS = 2 * 3600_000;
const SILENT_MS = 10 * 60_000;

export type JobBrief = { id: string; status: string; ledger_id: string | null; last_heard_at: string | null; started_at: string | null; created_at: string };

/**
 * Reservations older than 2 hours whose job is finished or silent, or that no job holds, are given back.
 * A job still reporting keeps its reservation.
 */
export function staleReservations(reserved: Pick<LedgerRow, "id" | "status" | "created_at">[], jobs: JobBrief[], now: Date): string[] {
  const byLedger = new Map(jobs.filter((j) => j.ledger_id).map((j) => [j.ledger_id!, j]));
  const t = now.getTime();
  return reserved
    .filter((r) => r.status === "reserved" && t - new Date(r.created_at).getTime() >= STALE_RESERVATION_MS)
    .filter((r) => {
      const j = byLedger.get(r.id);
      if (!j) return true;
      if (j.status !== "queued" && j.status !== "running") return true;
      const heard = new Date(j.last_heard_at ?? j.started_at ?? j.created_at).getTime();
      return t - heard >= SILENT_MS;
    })
    .map((r) => r.id);
}

export const TRANSFER_KEEP_DAYS = 62;
