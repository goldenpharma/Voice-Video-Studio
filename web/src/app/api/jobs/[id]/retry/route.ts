import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { loadJob, retryJob } from "@/lib/jobs";
import { relinkPlanJob } from "@/lib/scenes";
import { retryTake, takeIdForJob } from "@/lib/voice-takes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Try again" / "Start again" after a failure or a Stop: a fresh job doing the same work. Never automatic. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  const { id } = await params;
  try {
    // A voice job belongs to a take: start it again through the take, so the take follows the new job.
    const takeId = await takeIdForJob(id);
    if (takeId) {
      const t = await retryTake(me, takeId);
      if (!t.ok) return NextResponse.json({ ok: false, error: t.error }, { status: 400 });
      return NextResponse.json({ ok: true, jobId: t.jobId });
    }
    const before = await loadJob(id);
    const r = await retryJob(id, { id: me.id, name: me.display_name || me.email });
    if (!r.ok) return NextResponse.json({ ok: false, reason: r.reason, error: r.message }, { status: r.reason === "not_connected" ? 409 : 400 });
    // A scene plan saves only its own job's result: point the plan at the new job.
    if (before?.type === "llm.scene_plan") await relinkPlanJob(id, r.jobId);
    return NextResponse.json({ ok: true, jobId: r.jobId });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not start the job again. Try again." }, { status: 500 });
  }
}
