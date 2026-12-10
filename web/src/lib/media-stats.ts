import "server-only";
import { studioDb } from "@/lib/supabase/service";

export type FileStats = { count: number; bytes: number };

/** Files stored now (not yet deleted). */
export async function fileStats(): Promise<FileStats> {
  const { data, error } = await studioDb().from("media_files").select("bytes").is("deleted_at", null);
  if (error) throw new Error("Could not read files");
  const rows = (data ?? []) as { bytes: number | null }[];
  return { count: rows.length, bytes: rows.reduce((s, r) => s + Number(r.bytes ?? 0), 0) };
}

/** The hourly cleanup runs at minute 0 of every hour (web/vercel.json). */
export function nextHourlyRun(now: Date = new Date()): Date {
  const next = new Date(now);
  next.setUTCMinutes(0, 0, 0);
  next.setUTCHours(next.getUTCHours() + 1);
  return next;
}
