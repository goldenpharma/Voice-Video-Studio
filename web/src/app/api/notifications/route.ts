import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiMember } from "@/lib/api-member";
import { listNotifications, markNotificationsRead } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UNAUTH = () => NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });

/** The bell: the member's latest notifications and how many are unread (the owner also sees the owner's ones). */
export async function GET() {
  const me = await apiMember();
  if (!me) return UNAUTH();
  try {
    return NextResponse.json({ ok: true, ...(await listNotifications(me)) });
  } catch {
    return NextResponse.json({ ok: true, items: [], unread: 0 });
  }
}

const body = z.object({ id: z.string().uuid().optional() });

/** Marks one notification (or all of them) read. */
export async function POST(request: NextRequest) {
  const me = await apiMember();
  if (!me) return UNAUTH();
  const parsed = body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Check the request." }, { status: 400 });
  try {
    await markNotificationsRead(me, parsed.data.id);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not mark it read. Try again." }, { status: 500 });
  }
}
