import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiMember } from "@/lib/api-member";
import { countRunning, listJobViews, startJob, type JobFilter } from "@/lib/jobs";
import { jobTypeDef } from "@/lib/job-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UNAUTH = () => NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });

/** Jobs list (Running / Failed / All, last 7 days). `?count=running` returns only the running count. */
export async function GET(request: NextRequest) {
  const me = await apiMember();
  if (!me) return UNAUTH();
  try {
    if (request.nextUrl.searchParams.get("count") === "running") return NextResponse.json({ ok: true, running: await countRunning() });
    const raw = request.nextUrl.searchParams.get("filter");
    const filter: JobFilter = raw === "running" || raw === "failed" ? raw : "all";
    return NextResponse.json({ ok: true, jobs: await listJobViews(filter) });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not read the jobs. Reload the page." }, { status: 500 });
  }
}

const body = z.object({
  type: z.string().max(64),
  projectId: z.string().uuid().nullable().optional(),
  stepNo: z.number().int().min(1).max(13).nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
});

/** Starts a job a member may start from the browser. Paid amounts and keys are never taken from the browser. */
export async function POST(request: NextRequest) {
  const me = await apiMember();
  if (!me) return UNAUTH();
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Check the request." }, { status: 400 });
  const def = jobTypeDef(parsed.data.type);
  if (!def || !def.browserStartable) return NextResponse.json({ ok: false, error: "This kind of job cannot be started here." }, { status: 400 });
  try {
    // paid-jobs-ok: only browser-startable types reach here, and none of them is paid (guard-review test).
    const r = await startJob({
      type: parsed.data.type,
      projectId: parsed.data.projectId ?? null,
      stepNo: parsed.data.stepNo ?? null,
      title: parsed.data.title,
      input: parsed.data.input,
      actor: { id: me.id, name: me.display_name || me.email },
    });
    if (!r.ok) return NextResponse.json({ ok: false, reason: r.reason, error: r.message }, { status: r.reason === "not_connected" ? 409 : 400 });
    return NextResponse.json({ ok: true, jobId: r.jobId, sent: r.sent });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not start the job. Try again." }, { status: 500 });
  }
}
