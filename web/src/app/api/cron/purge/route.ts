import { NextResponse, type NextRequest } from "next/server";
import { bearerMatches } from "@/lib/bearer";
import { purgeExpiredFiles } from "@/lib/purge";
import { writeAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Hourly cleaner, called by Vercel Cron with `Authorization: Bearer CRON_SECRET`. */
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  if (!bearerMatches(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const result = await purgeExpiredFiles();
    if (result.expiredDeleted + result.orphansDeleted + result.failedBatches > 0) {
      await writeAudit(null, "cleanup.run", { source: "hourly", ...result });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch {
    return NextResponse.json({ ok: false, error: "purge_failed" }, { status: 500 });
  }
}
