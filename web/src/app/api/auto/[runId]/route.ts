import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { getRunView } from "@/lib/auto/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One run for the run page's 4-second check (any member may watch; G6). */
export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  const { runId } = await params;
  try {
    const run = await getRunView(runId);
    if (!run) return NextResponse.json({ ok: false, error: "That run is not here." }, { status: 404 });
    return NextResponse.json({ ok: true, run });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not read the run. Reload the page." }, { status: 500 });
  }
}
