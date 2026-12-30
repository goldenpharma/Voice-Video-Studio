import { logError } from "@/lib/log";
import { NextResponse, type NextRequest } from "next/server";
import { bearerMatches } from "@/lib/bearer";
import { purgeExpiredFiles } from "@/lib/purge";
import { writeAudit } from "@/lib/audit";
import { usageCleanup } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Hourly cleaner, called by Vercel Cron with `Authorization: Bearer CRON_SECRET`: expired files (rule 6), then
 * stale money reservations, Modal use over the free credit (once a day) and old transfer-log rows (Phase 17).
 * Every run leaves one audit row so Self-test can check that the cleanup ran in the last 2 hours.
 */
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  if (!bearerMatches(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const result = await purgeExpiredFiles();
    const usage = await usageCleanup();
    await writeAudit(null, "cleanup.run", { source: "hourly", ...result, ...usage });
    return NextResponse.json({ ok: true, ...result, ...usage });
  } catch (e) {
    logError("cron.purge", e);
    return NextResponse.json({ ok: false, error: "purge_failed" }, { status: 500 });
  }
}
