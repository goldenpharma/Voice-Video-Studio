import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { fileStats } from "@/lib/media-stats";
import { QUOTA, usedToday } from "@/lib/youtube-core";
import { formatDate, formatTime } from "@/lib/format";
import {
  activityCsv,
  claudeMeterUsage,
  egress,
  filterActivity,
  googleChars,
  istMonthKey,
  modalMeterUsage,
  modalOverflowDue,
  monthRange,
  paidMeter,
  perVideo,
  staleReservations,
  toActivity,
  type ActivityFilter,
  type ActivityRow,
  type ClaudeMeterUsage,
  type Egress,
  type GoogleChars,
  type LedgerRow,
  type ModalMeterUsage,
  type PaidMeter,
  type PerVideo,
  type ReservationJob,
  type UsageSettings,
} from "@/lib/usage-core";

export const LEDGER_COLUMNS = "id, meter, provider, action, project_id, job_id, units, unit_label, amount_usd, amount_inr, status, note, created_by, created_at";
const MAX_ROWS = 20_000;
export const TRANSFER_KEEP_DAYS = 62;

export async function monthLedger(key: string): Promise<LedgerRow[]> {
  const { start, end } = monthRange(key);
  const { data, error } = await studioDb()
    .from("cost_ledger")
    .select(LEDGER_COLUMNS)
    .gte("created_at", start.toISOString())
    .lt("created_at", end.toISOString())
    .order("created_at", { ascending: false })
    .limit(MAX_ROWS);
  if (error) throw new Error("Could not read the spending records");
  return (data ?? []) as LedgerRow[];
}

async function monthTransferBytes(key: string): Promise<number> {
  const { start, end } = monthRange(key);
  const { data, error } = await studioDb().from("transfer_log").select("bytes").gte("created_at", start.toISOString()).lt("created_at", end.toISOString()).limit(200_000);
  if (error) return 0;
  return ((data ?? []) as { bytes: number | string }[]).reduce((t, r) => t + (Number(r.bytes) || 0), 0);
}

async function googleFreeChars(): Promise<number> {
  const { data } = await studioDb().from("price_table").select("free_units_per_month").eq("key", "google.chirp3").maybeSingle();
  const v = Number((data as { free_units_per_month: number | null } | null)?.free_units_per_month);
  return Number.isFinite(v) && v >= 0 ? v : 1_000_000;
}

async function names(rows: LedgerRow[]): Promise<{ members: Map<string, string>; projects: Map<string, string> }> {
  const db = studioDb();
  const memberIds = [...new Set(rows.map((r) => r.created_by).filter(Boolean))] as string[];
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter(Boolean))] as string[];
  const [m, p] = await Promise.all([
    memberIds.length ? db.from("members").select("id, display_name, email").in("id", memberIds) : Promise.resolve({ data: [] }),
    projectIds.length ? db.from("projects").select("id, title").in("id", projectIds) : Promise.resolve({ data: [] }),
  ]);
  return {
    members: new Map(((m.data ?? []) as { id: string; display_name: string; email: string }[]).map((x) => [x.id, x.display_name || x.email])),
    projects: new Map(((p.data ?? []) as { id: string; title: string }[]).map((x) => [x.id, x.title])),
  };
}

export type UsageView = {
  month: string;
  paid: PaidMeter;
  claude: ClaudeMeterUsage;
  modal: ModalMeterUsage;
  google: GoogleChars;
  youtube: { usedToday: number; daily: number };
  files: { storedBytes: number; count: number };
  egress: Egress;
  usdRate: number;
  nothingSpent: boolean;
};

export type UsagePrivate = {
  activity: ActivityRow[];
  perVideo: { rows: PerVideo[]; averagePaidInr: number; averageClaudeInr: number };
  filters: { services: { key: string; label: string }[]; projects: { id: string; title: string }[]; members: { id: string; name: string }[] };
};

function usageSettings(s: Awaited<ReturnType<typeof getSettings>>): UsageSettings {
  return {
    budget_cap_inr: s.budget_cap_inr,
    budget_warn_percent: s.budget_warn_percent,
    usd_inr_rate: s.usd_inr_rate,
    claude_cap_usd: s.claude_cap_usd,
    modal_free_credit_usd: s.modal_free_credit_usd,
    egress_warn_gb: s.egress_warn_gb,
    egress_stop_warn_gb: s.egress_stop_warn_gb,
    supabase_egress_quota_gb: s.supabase_egress_quota_gb,
  };
}

/** The meters every member sees (no ledger rows, no prices). */
export async function loadUsage(key: string = istMonthKey(), now: Date = new Date()): Promise<{ view: UsageView; rows: LedgerRow[] }> {
  const [settings, rows, bytes, files, freeChars] = await Promise.all([getSettings(), monthLedger(key), monthTransferBytes(key), fileStats(), googleFreeChars()]);
  const s = usageSettings(settings);
  const view: UsageView = {
    month: key,
    paid: paidMeter(rows, s, key, now),
    claude: claudeMeterUsage(rows, s),
    modal: modalMeterUsage(rows, s),
    google: googleChars(rows, freeChars),
    youtube: { usedToday: usedToday(settings.youtube_quota_today, now), daily: QUOTA.daily },
    files: { storedBytes: files.bytes, count: files.count },
    egress: egress(bytes, s),
    usdRate: s.usd_inr_rate,
    nothingSpent: !rows.some((r) => (r.meter === "paid" || r.meter === "claude") && r.status !== "released" && Number(r.amount_inr) > 0),
  };
  return { view, rows };
}

/** Owner only (callers check): every paid action, per-video totals and the filter lists. */
export async function usagePrivate(rows: LedgerRow[], filter: ActivityFilter = {}): Promise<UsagePrivate> {
  const n = await names(rows);
  const money = rows.filter((r) => r.meter !== "modal" || r.provider !== "modal" || r.action === "modal.overflow");
  const all = money.filter((r) => r.meter !== "modal").map((r) => toActivity(r, n));
  const services = [...new Map(all.map((a) => [a.service, a.serviceLabel])).entries()].map(([key, label]) => ({ key, label }));
  return {
    activity: filterActivity(all, filter),
    perVideo: perVideo(rows, n.projects),
    filters: {
      services,
      projects: [...n.projects.entries()].map(([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title)),
      members: [...n.members.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    },
  };
}

export async function usageCsv(key: string, filter: ActivityFilter = {}): Promise<string> {
  const rows = await monthLedger(key);
  const p = await usagePrivate(rows, filter);
  return activityCsv(p.activity, { date: formatDate, time: formatTime });
}

// ---------------------------------------------------------------- prices (owner only; callers check)

export type PriceRow = {
  key: string;
  label: string;
  unit_label: string;
  price_usd: number | null;
  price_inr: number | null;
  free_units_per_month: number;
  meter: "paid" | "claude" | "modal";
  updated_at: string;
  updated_by: string | null;
  updated_by_name: string | null;
};

export async function listPrices(): Promise<PriceRow[]> {
  const db = studioDb();
  const { data, error } = await db.from("price_table").select("key, label, unit_label, price_usd, price_inr, free_units_per_month, meter, updated_at, updated_by").order("key", { ascending: true });
  if (error) throw new Error("Could not read prices");
  const rows = (data ?? []) as Omit<PriceRow, "updated_by_name">[];
  const ids = [...new Set(rows.map((r) => r.updated_by).filter(Boolean))] as string[];
  const m = ids.length ? await db.from("members").select("id, display_name, email").in("id", ids) : { data: [] };
  const who = new Map(((m.data ?? []) as { id: string; display_name: string; email: string }[]).map((x) => [x.id, x.display_name || x.email]));
  return rows.map((r) => ({
    ...r,
    label: r.label || r.key,
    unit_label: r.unit_label || "unit",
    updated_at: r.updated_at && !Number.isNaN(new Date(r.updated_at).getTime()) ? r.updated_at : "",
    price_usd: r.price_usd === null ? null : Number(r.price_usd),
    price_inr: r.price_inr === null ? null : Number(r.price_inr),
    free_units_per_month: Number(r.free_units_per_month ?? 0),
    updated_by_name: r.updated_by ? (who.get(r.updated_by) ?? null) : null,
  }));
}

export type PriceChange = { key: string; price_usd: number | null; price_inr: number | null; free_units_per_month: number };

/** Saves one price row. Exactly one of $ or ₹ is set. Returns false when the row does not exist. */
export async function savePrice(change: PriceChange, memberId: string): Promise<boolean> {
  const { data, error } = await studioDb()
    .from("price_table")
    .update({ price_usd: change.price_usd, price_inr: change.price_inr, free_units_per_month: change.free_units_per_month, updated_at: new Date().toISOString(), updated_by: memberId })
    .eq("key", change.key)
    .select("key");
  if (error) throw new Error("Could not save the price");
  return ((data ?? []) as unknown[]).length === 1;
}

// ---------------------------------------------------------------- hourly cleanup additions

export type UsageCleanupResult = { released: number; overflowInr: number; transferRowsDeleted: number };

/** Gives back money held by reservations older than 2 hours whose job finished or went silent. */
export async function releaseStaleReservations(now: Date = new Date()): Promise<number> {
  const db = studioDb();
  const cutoff = new Date(now.getTime() - 2 * 3600_000).toISOString();
  const { data, error } = await db.from("cost_ledger").select("id, status, created_at").eq("status", "reserved").lte("created_at", cutoff).limit(500);
  if (error) return 0;
  const rows = (data ?? []) as { id: string; status: "reserved"; created_at: string }[];
  if (!rows.length) return 0;
  const { data: jobs } = await db.from("jobs").select("id, ledger_id, status, last_heard_at, started_at, created_at").in("ledger_id", rows.map((r) => r.id));
  const stale = staleReservations(rows, (jobs ?? []) as ReservationJob[], now);
  let released = 0;
  for (const id of stale.release) {
    const { data: changed } = await db.from("cost_ledger").update({ status: "released", settled_at: now.toISOString(), note: "Given back by the hourly cleanup (the job had failed, or no job used it)." }).eq("id", id).eq("status", "reserved").select("id");
    released += ((changed ?? []) as unknown[]).length;
  }
  // A finished job may have spent the money even though its cost was never recorded: keep it as spent (rule 4).
  for (const id of stale.settle) {
    await db
      .from("cost_ledger")
      .update({ status: "final", settled_at: now.toISOString(), note: "Kept at the reserved amount by the hourly cleanup (the job finished but its real cost was not recorded)." })
      .eq("id", id)
      .eq("status", "reserved");
  }
  // A silent job is timed out first; the failure path then settles what it spent or gives the rest back.
  if (stale.timeOutJobs.length) {
    const { timeOutSilentJob } = await import("@/lib/jobs");
    for (const jobId of stale.timeOutJobs) await timeOutSilentJob(jobId).catch(() => null);
  }
  return released;
}

/** Once a day: Modal use over the free credit is written as a paid row so the ₹1,000 cap covers it (A17.1). */
export async function chargeModalOverflow(now: Date = new Date()): Promise<number> {
  const db = studioDb();
  const key = istMonthKey(now);
  const [settings, rows] = await Promise.all([getSettings(), monthLedger(key)]);
  const charged = rows.filter((r) => r.meter === "paid" && r.provider === "modal" && r.action === "modal.overflow" && r.status !== "released");
  const today = formatDate(now);
  if (charged.some((r) => formatDate(r.created_at) === today)) return 0;
  const s = usageSettings(settings);
  const used = modalMeterUsage(rows, s).usedUsd;
  const already = charged.reduce((t, r) => t + (Number(r.amount_usd) || 0), 0);
  const due = modalOverflowDue(used, s.modal_free_credit_usd, already, s.usd_inr_rate);
  if (!due) return 0;
  // Money already spent: written as final even past the cap (the cap then stops the next paid action).
  const { error } = await db.from("cost_ledger").insert({
    meter: "paid",
    provider: "modal",
    action: "modal.overflow",
    amount_usd: due.usd,
    amount_inr: due.inr,
    usd_inr_rate: s.usd_inr_rate,
    status: "final",
    note: "Worker time over Modal's free credit this month.",
    settled_at: now.toISOString(),
  });
  // Two cleanups at once: the database allows one overflow charge per IST day (unique index), so the second one
  // gets a unique-violation (23505) and that day is already charged.
  if (error) return 0;
  return due.inr;
}

export async function pruneTransferLog(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - TRANSFER_KEEP_DAYS * 86_400_000).toISOString();
  const { data, error } = await studioDb().from("transfer_log").delete().lte("created_at", cutoff).select("id");
  return error ? 0 : ((data ?? []) as unknown[]).length;
}

export async function usageCleanup(now: Date = new Date()): Promise<UsageCleanupResult> {
  const out: UsageCleanupResult = { released: 0, overflowInr: 0, transferRowsDeleted: 0 };
  try {
    out.released = await releaseStaleReservations(now);
  } catch {
    // next hour
  }
  try {
    out.overflowInr = await chargeModalOverflow(now);
  } catch {
    // next hour
  }
  try {
    out.transferRowsDeleted = await pruneTransferLog(now);
  } catch {
    // next hour
  }
  return out;
}
