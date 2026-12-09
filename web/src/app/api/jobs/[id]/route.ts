import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { getJobView } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One job for the progress card (polled every 4 seconds). Also marks a job silent for 10 minutes as failed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  const { id } = await params;
  try {
    const job = await getJobView(id);
    if (!job) return NextResponse.json({ ok: false, error: "That job is not here." }, { status: 404 });
    return NextResponse.json({ ok: true, job });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not read the job." }, { status: 500 });
  }
}
