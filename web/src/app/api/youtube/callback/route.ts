import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { handleCallback } from "@/lib/youtube-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Phase 16: Google sends the owner back here. The one-time code is swapped for a refresh token on the server and
 * stored sealed in the key vault; only a short result code goes back to the browser (never a token).
 */
export async function GET(request: Request) {
  const me = await apiMember();
  if (!me) return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
  const q = new URL(request.url).searchParams;
  let to = "/channels";
  try {
    const r = await handleCallback(me, { code: q.get("code"), state: q.get("state"), error: q.get("error") });
    to = r.slug ? `/channels/${r.slug}?yt=${r.code}` : `/channels?yt=${r.code}`;
  } catch {
    to = "/channels?yt=save_failed";
  }
  return NextResponse.redirect(new URL(to, request.url), { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
