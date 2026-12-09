/** Display helpers. All dates and times use Asia/Kolkata (IST). */

export const IST = "Asia/Kolkata";

const inrWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inrPaise = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹1,25,000 — Indian digit grouping; paise shown only under ₹100. */
export function formatINR(amount: number): string {
  if (!Number.isFinite(amount)) return "₹0";
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const showPaise = abs < 100 && Math.round(abs * 100) % 100 !== 0;
  return `${sign}₹${showPaise ? inrPaise.format(abs) : inrWhole.format(Math.round(abs))}`;
}

export function usdToInr(usd: number, rate: number): number {
  return Math.round(usd * rate * 100) / 100;
}

/** $100 or $2.40 (cents only when there are some). */
export function formatUSD(amount: number): string {
  if (!Number.isFinite(amount)) return "$0";
  const sign = amount < 0 ? "-" : "";
  const cents = Math.round(Math.abs(amount) * 100);
  return `${sign}$${cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)}`;
}

/** The amount line of a budget meter: dollars for the Claude credit (set in $), rupees otherwise. */
export function meterAmounts(r: { meter: string; spentInr: number; capInr: number | null; usdRate?: number }): string {
  const cap = r.capInr ?? 0;
  if (r.meter === "claude" && r.usdRate && r.usdRate > 0) return `${formatUSD(r.spentInr / r.usdRate)} of ${formatUSD(cap / r.usdRate)}`;
  return `${formatINR(r.spentInr)} of ${formatINR(cap)}`;
}

/** "83% used", shown beside a meter once it reaches the warning level. */
export function percentUsed(percent: number): string {
  return `${Math.min(100, Math.floor(percent))}% used`;
}

function toDate(d: Date | string | number): Date {
  return d instanceof Date ? d : new Date(d);
}

/** 09/12/2026 */
export function formatDate(d: Date | string | number): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(toDate(d));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")}`;
}

/** 12:00 AM IST */
export function formatTime(d: Date | string | number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: IST,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(toDate(d));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()} IST`;
}

/** 09/12/2026, 12:00 AM IST */
export function formatDateTime(d: Date | string | number): string {
  return `${formatDate(d)}, ${formatTime(d)}`;
}

/** 9:21 or 1:02:03 */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** 2h ago */
export function formatAgo(d: Date | string | number, now: Date = new Date()): string {
  const diff = Math.max(0, Math.floor((now.getTime() - toDate(d).getTime()) / 1000));
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

/** "Deleted in 5 h 20 min"; `soon` is true under 3 hours (shown in amber). */
export function formatExpiresIn(
  expiresAt: Date | string | number | null,
  now: Date = new Date(),
): { text: string; soon: boolean } | null {
  if (expiresAt === null) return null;
  const mins = Math.floor((toDate(expiresAt).getTime() - now.getTime()) / 60000);
  if (mins <= 0) return { text: "Deleting now", soon: true };
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const text = h >= 48 ? `Deleted in ${Math.floor(h / 24)} days` : h > 0 ? `Deleted in ${h} h ${m} min` : `Deleted in ${m} min`;
  return { text, soon: mins < 180 };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
