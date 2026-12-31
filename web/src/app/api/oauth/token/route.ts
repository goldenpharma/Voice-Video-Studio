import { NextResponse } from "next/server";
import { logError, logEvent } from "@/lib/log";
import { memberById, originOf, signingKey } from "@/lib/mcp/oauth";
import { exchange } from "@/lib/mcp/oauth-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };

/** Swaps Claude's sign-in code, or its refresh token, for fresh tokens. A removed member gets nothing. */
export async function POST(request: Request) {
  const form: Record<string, string> = {};
  try {
    const params = new URLSearchParams(await request.text());
    for (const [k, v] of params) form[k] = v;
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400, headers: NO_STORE });
  }
  try {
    const r = exchange(form, originOf(request), signingKey());
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.error === "invalid_client" ? 401 : 400, headers: NO_STORE });
    const member = await memberById(r.memberId);
    if (!member) return NextResponse.json({ error: "invalid_grant" }, { status: 400, headers: NO_STORE });
    if (form.grant_type === "authorization_code") logEvent("mcp.connected", { member: member.id, role: member.role });
    return NextResponse.json(r.tokens, { headers: NO_STORE });
  } catch (e) {
    logError("mcp.token", e);
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: NO_STORE });
  }
}
