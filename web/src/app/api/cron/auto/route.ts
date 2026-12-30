import { logError } from "@/lib/log";
import { NextResponse, type NextRequest } from "next/server";
import { bearerMatches } from "@/lib/bearer";
import { advanceAllRunning } from "@/lib/auto/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Every 2 minutes (Vercel Cron, `Authorization: Bearer CRON_SECRET`): moves on every working "video from a prompt"
 * whose lease is free — catches lost worker callbacks and quiet jobs. Light: database reads and at most one job start
 * per run, 20 runs per call. Answers ok with missing:true while the tables are not set up yet.
 */
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  if (!bearerMatches(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const result = await advanceAllRunning(20);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    logError("cron.auto", e);
    return NextResponse.json({ ok: false, error: "advance_failed" }, { status: 500 });
  }
}
