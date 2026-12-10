import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { STATE_NONCE_COOKIE, connectUrl } from "@/lib/youtube-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;

/**
 * Phase 16: Channels → "Connect YouTube" (owner only). Sends the owner to Google's sign-in with a signed, 10-minute
 * state. Without the Google sign-in client in Settings it goes back to the channel with "Not connected yet".
 */
export async function GET(request: Request) {
  const me = await apiMember();
  if (!me) return new NextResponse(null, { status: 401 });
  const slug = new URL(request.url).searchParams.get("channel") ?? "";
  if (!SLUG.test(slug)) return new NextResponse(null, { status: 404 });
  const back = (code: string) => NextResponse.redirect(new URL(`/channels/${slug}?yt=${code}`, request.url), { status: 303 });
  if (me.role !== "owner") return back("owner_only");
  try {
    const r = await connectUrl(me, slug);
    if (!r.ok) return back(r.reason === "not_connected" ? "not_connected" : "no_channel_here");
    const res = NextResponse.redirect(r.url, { status: 303, headers: { "Cache-Control": "no-store" } });
    // Single-use state: the callback needs this cookie's nonce to match the state Google sends back.
    res.cookies.set(STATE_NONCE_COOKIE, r.nonce, { httpOnly: true, secure: new URL(request.url).protocol === "https:", sameSite: "lax", path: "/api/youtube/callback", maxAge: 600 });
    return res;
  } catch {
    return back("save_failed");
  }
}
