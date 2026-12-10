import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { fileStats } from "@/lib/media-stats";
import type { Member } from "@/lib/members";
import type { StudioSettings } from "@/lib/settings-schema";
import {
  activity,
  claudeCard,
  counts,
  filesCard,
  googleChars,
  istDay,
  istMonthRange,
  modalCard,
  modalOverflowDue,
  monthOptions,
  paidCard,
  perVideo,
  SERVICE_LABELS,
  staleReservations,
  TRANSFER_KEEP_DAYS,
  youtubeToday,
  type ActivityFilter,
  type ActivityRow,
  type ClaudeCard,
  type FilesCard,
  type JobBrief,
  type LedgerRow,
  type ModalCard,
  type MonthRange,
  type PaidCard,
  type PerVideoRow,
} from "@/lib/usage-core";

const LEDGER_COLUMNS = "id, meter, provider, action, project_id, job_id, units, unit_label, amount_usd, amount_inr, status, note, created_by, created_at";
const MAX_ROWS = 20_000;

export type PriceRow = {
  key: string;
  label: string;
  unitLabel: string;
  priceUsd: number | null;
  priceInr: number | null;
  freeUnits: number;
  meter: "paid" | "claude" | "modal";
  updatedAt: string | null;
  updatedBy: string | null;
};

export type UsageView = {
  month: MonthRange;
  months: { key: string; label: string }[];
  isCurrentMonth: boolean;
  usdRate: number;
  paid: PaidCard;
  claude: ClaudeCard;
  modal: ModalCard;
  google: { used: number; free: number };
  youtube: { used: number; daily: number };
  files: FilesCard;
  perVideo: { rows: PerVideoRow[]; averageInr: number };
  spentAnything: boolean;
  /** Owner only (A17.5): editors get null for both. */
  activity: ActivityRow[] | null;
  filterOptions: { services: { key: string; label: string }[]; projects: { key: string; label: string }[]; people: { key: string; label: string }[] } | null;
  prices: PriceRow[] | null;
};

export async function monthLedger(range: MonthRange): Promise<LedgerRow[]> {
  const { data, error } = await studioDb()
    .from("cost_ledger")
    .select(LEDGER_COLUMNS)
    .gte("created_at", range.start.toISOString())
    .lt("created_at", range.end.toISOString())
    .order("created_at", { ascending: false })
    .limit(MAX_ROWS);
  if (error) throw new Error("Could not read the spending list");
  return (data ?? []) as LedgerRow[];
}

async function computeByJob(rows: LedgerRow[]): Promise<(id: string | null) => "cpu" | "gpu" | null> {
  const ids = [...new Set(rows.filter((r) => r.meter === "modal" && r.job_id).map((r) => r.job_id!))];
  const map = new Map<string, "cpu" | "gpu">();
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await studioDb().from("jobs").select("id, compute").in("id", ids.slice(i, i + 500));
    for (const j of (data ?? []) as { id: string; compute: "cpu" | "gpu" }[]) map.set(j.id, j.compute);
  }
  return (id) => (id ? (map.get(id) ?? null) : null);
}

async function sentBytes(range: MonthRange): Promise<number> {
  const { data, error } = await studioDb()
    .from("transfer_log")
    .select("bytes")
    .gte("created_at", range.start.toISOString())
    .lt("created_at", range.end.toISOString())
    .limit(200_000);
  if (error) return 0;
  return ((data ?? []) as { bytes: number | string }[]).reduce((t, r) => t + (Number(r.bytes) || 0), 0);
}

async function googleFreeChars(): Promise<number> {
  const { data } = await studioDb().from("price_table").select("free_units_per_month").eq("key", "google.chirp3").maybeSingle();
  const v = Number((data as { free_units_per_month?: number | string } | null)?.free_units_per_month);
  return Number.isFinite(v) && v > 0 ? v : 1_000_000;
}

export async function listPrices(): Promise<PriceRow[]> {
  const { data, error } = await studioDb().from("price_table").select("key, label, unit_label, price_usd, price_inr, free_units_per_month, meter, updated_at, updated_by").order("key", { ascending: true });
  if (error) throw new Error("Could not read prices");
  const rows = (data ?? []) as {
    key: string;
    label: string;
    unit_label: string;
    price_usd: number | string | null;
    price_inr: number | string | null;
    free_units_per_month: number | string;
    meter: PriceRow["meter"];
    updated_at: string | null;
    updated_by: string | null;
  }[];
  const ids = [...new Set(rows.map((r) => r.updated_by).filter(Boolean))] as string[];
  const names = await memberNames(ids);
  const toNum = (v: number | string | null) => (v === null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  return rows.map((r) => ({
    key: r.key,
    label: r.label,
    unitLabel: r.unit_label,
    priceUsd: toNum(r.price_usd),
    priceInr: toNum(r.price_inr),
    freeUnits: Number(r.free_units_per_month) || 0,
    meter: r.meter,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by ? (names.get(r.updated_by) ?? null) : null,
  }));
}

async function memberNames(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data } = await studioDb().from("members").select("id, display_name, email").in("id", ids);
  return new Map(((data ?? []) as { id: string; display_name: string; email: string }[]).map((m) => [m.id, m.display_name || m.email]));
}

async function projectTitles(ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await studioDb().from("projects").select("id, title").in("id", ids.slice(i, i + 500));
    for (const p of (data ?? []) as { id: string; title: string }[]) map.set(p.id, p.title);
  }
  return map;
}

/** Everything the Usage page shows. Editors get the meters and per-video totals only (A17.5). */
export async function loadUsage(me: Pick<Member, "role">, monthKey: string | null, filter: ActivityFilter = {}, now: Date = new Date()): Promise<UsageView> {
  const range = istMonthRange(monthKey, now);
  const isCurrentMonth = range.start.getTime() <= now.getTime() && now.getTime() < range.end.getTime();
  const [settings, rows, stored, sent, freeChars] = await Promise.all([getSettings(), monthLedger(range), fileStats(), sentBytes(range), googleFreeChars()]);
  const computeOf = await computeByJob(rows);
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter(Boolean))] as string[];
  const titles = await projectTitles(projectIds);
  const owner = me.role === "owner";

  let act: ActivityRow[] | null = null;
  let filterOptions: UsageView["filterOptions"] = null;
  let prices: PriceRow[] | null = null;
  if (owner) {
    const people = await memberNames([...new Set(rows.map((r) => r.created_by).filter(Boolean))] as string[]);
    act = activity(rows, { member: people, project: titles }, filter);
    const listed = rows.filter((r) => r.meter !== "modal");
    const services = [...new Set(listed.map((r) => r.provider))];
    filterOptions = {
      services: services.map((k) => ({ key: k, label: SERVICE_LABELS[k] ?? "Other" })),
      projects: [...new Set(listed.map((r) => r.project_id).filter(Boolean))].map((k) => ({ key: k!, label: titles.get(k!) ?? "A deleted video" })),
      people: [...people.entries()].map(([key, label]) => ({ key, label })),
    };
    prices = await listPrices();
  }

  return {
    month: range,
    months: monthOptions(now),
    isCurrentMonth,
    usdRate: settings.usd_inr_rate,
    paid: paidCard(rows, settings, range, now),
    claude: claudeCard(rows, settings),
    modal: modalCard(rows, settings, computeOf),
    google: googleChars(rows, freeChars),
    youtube: youtubeToday(settings.youtube_quota_today, now),
    files: filesCard(stored.bytes, sent, settings),
    perVideo: perVideo(rows, titles),
    spentAnything: rows.some((r) => r.meter !== "modal" && counts(r)),
    activity: act,
    filterOptions,
    prices,
  };
}

// ---------------------------------------------------------------- prices (owner only)

export type PriceEdit = { key: string; priceUsd: number | null; priceInr: number | null; freeUnits: number };

export async function savePrice(me: Member, edit: PriceEdit): Promise<{ ok: true } | { ok: false; error: string }> {
  if (me.role !== "owner") return { ok: false, error: "Only the owner can change prices." };
  if (!/^[a-z0-9_.]{2,60}$/.test(edit.key)) return { ok: false, error: "That price is not here." };
  const bad = (v: number | null) => v !== null && (!Number.isFinite(v) || v < 0 || v > 1_00_000);
  if (bad(edit.priceUsd) || bad(edit.priceInr)) return { ok: false, error: "Prices must be 0 or more." };
  if (edit.priceUsd === null && edit.priceInr === null) return { ok: false, error: "Enter a price in $ or ₹." };
  if (!Number.isFinite(edit.freeUnits) || edit.freeUnits < 0 || edit.freeUnits > 1e12) return { ok: false, error: "Free units must be 0 or more." };
  const { data, error } = await studioDb()
    .from("price_table")
    .update({ price_usd: edit.priceUsd, price_inr: edit.priceInr, free_units_per_month: Math.round(edit.freeUnits), updated_at: new Date().toISOString(), updated_by: me.id })
    .eq("key", edit.key)
    .select("key");
  if (error) return { ok: false, error: "Could not save the price. Try again." };
  if (!data || (data as unknown[]).length === 0) return { ok: false, error: "That price is not here." };
  return { ok: true };
}

// ---------------------------------------------------------------- hourly upkeep

export type UpkeepResult = { overflowInr: number; released: number; transferRowsDeleted: number };

/**
 * Run by the hourly cleanup route (no new scheduled job): writes the Modal free-credit overflow to the paid meter at
 * most once per IST day, gives back stale reservations, and trims the transfer log to 62 days.
 */
export async function runUsageUpkeep(now: Date = new Date(), settingsIn?: StudioSettings): Promise<UpkeepResult> {
  const db = studioDb();
  const settings = settingsIn ?? (await getSettings());
  const out: UpkeepResult = { overflowInr: 0, released: 0, transferRowsDeleted: 0 };

  // 1. Modal overflow (A17.1), once a day.
  try {
    const range = istMonthRange(null, now);
    const rows = await monthLedger(range);
    const day = istDay(now);
    const overflow = rows.filter((r) => r.provider === "modal" && r.action === "modal.overflow" && counts(r));
    if (!overflow.some((r) => r.note === day)) {
      const rate = settings.usd_inr_rate;
      const used = rows.filter((r) => r.meter === "modal" && counts(r)).reduce((t, r) => t + (Number(r.amount_usd) > 0 ? Number(r.amount_usd) : Number(r.amount_inr) / rate), 0);
      const already = overflow.reduce((t, r) => t + (Number(r.amount_usd) || 0), 0);
      const due = modalOverflowDue(used, settings.modal_free_credit_usd, already, rate);
      if (due) {
        const { error } = await db.from("cost_ledger").insert({
          meter: "paid",
          provider: "modal",
          action: "modal.overflow",
          amount_inr: due.inr,
          amount_usd: due.usd,
          usd_inr_rate: rate,
          status: "final",
          note: day,
          settled_at: now.toISOString(),
        });
        if (!error) out.overflowInr = due.inr;
      }
    }
  } catch {
    // Information only; tried again next hour.
  }

  // 2. Stale reservations (older than 2 hours, job finished or silent).
  try {
    const cutoff = new Date(now.getTime() - 2 * 3600_000).toISOString();
    const { data } = await db.from("cost_ledger").select("id, status, created_at").eq("status", "reserved").lte("created_at", cutoff).limit(500);
    const reserved = (data ?? []) as { id: string; status: "reserved"; created_at: string }[];
    if (reserved.length) {
      const { data: jobs } = await db
        .from("jobs")
        .select("id, status, ledger_id, last_heard_at, started_at, created_at")
        .in(
          "ledger_id",
          reserved.map((r) => r.id),
        );
      const ids = staleReservations(reserved, (jobs ?? []) as JobBrief[], now);
      if (ids.length) {
        const { data: done } = await db.from("cost_ledger").update({ status: "released", settled_at: now.toISOString(), note: "Released by the hourly check" }).in("id", ids).eq("status", "reserved").select("id");
        out.released = (done ?? []).length;
      }
    }
  } catch {
    // Tried again next hour.
  }

  // 3. Transfer log older than 62 days.
  try {
    const old = new Date(now.getTime() - TRANSFER_KEEP_DAYS * 86_400_000).toISOString();
    const { data } = await db.from("transfer_log").delete().lte("created_at", old).select("id");
    out.transferRowsDeleted = (data ?? []).length;
  } catch {
    // Tried again next hour.
  }
  return out;
}
