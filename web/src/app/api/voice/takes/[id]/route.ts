import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { getTakeView } from "@/lib/voice-takes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One voice take with its paragraphs and job progress (polled every 4 seconds while it is being made). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  const { id } = await params;
  try {
    const take = await getTakeView(me, id);
    if (!take) return NextResponse.json({ ok: false, error: "That voiceover is not here." }, { status: 404 });
    return NextResponse.json({ ok: true, take });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not read the voiceover." }, { status: 500 });
  }
}
