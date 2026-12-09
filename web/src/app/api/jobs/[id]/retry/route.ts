import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { retryJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Try again" after a failure: a fresh job doing the same work. Never automatic. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  const { id } = await params;
  try {
    const r = await retryJob(id, { id: me.id, name: me.display_name || me.email });
    if (!r.ok) return NextResponse.json({ ok: false, reason: r.reason, error: r.message }, { status: r.reason === "not_connected" ? 409 : 400 });
    return NextResponse.json({ ok: true, jobId: r.jobId });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not start the job again. Try again." }, { status: 500 });
  }
}
