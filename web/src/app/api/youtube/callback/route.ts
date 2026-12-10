import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { STATE_NONCE_COOKIE, handleCallback } from "@/lib/youtube-oauth";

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
  const cookieNonce = readCookie(request.headers.get("cookie"), STATE_NONCE_COOKIE);
  let to = "/channels";
  try {
    const r = await handleCallback(me, { code: q.get("code"), state: q.get("state"), error: q.get("error"), cookieNonce });
    to = r.slug ? `/channels/${r.slug}?yt=${r.code}` : `/channels?yt=${r.code}`;
  } catch {
    to = "/channels?yt=save_failed";
  }
  const res = NextResponse.redirect(new URL(to, request.url), { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  // Used once: cleared whatever the result, so the same state cannot be replayed.
  res.cookies.set(STATE_NONCE_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/api/youtube/callback", maxAge: 0 });
  return res;
}

function readCookie(header: string | null, name: string): string | null {
  for (const part of String(header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()) || null;
  }
  return null;
}
