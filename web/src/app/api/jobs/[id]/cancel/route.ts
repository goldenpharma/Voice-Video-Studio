import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { cancelJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  const { id } = await params;
  try {
    const r = await cancelJob(id, { id: me.id, name: me.display_name || me.email });
    return NextResponse.json(r.ok ? { ok: true } : { ok: false, error: r.message }, { status: r.ok ? 200 : 409 });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not stop the job. Try again." }, { status: 500 });
  }
}
