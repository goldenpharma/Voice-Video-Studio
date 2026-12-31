import { NextResponse } from "next/server";
import { NotConfiguredError } from "@/lib/env";
import { signingKey } from "@/lib/mcp/oauth";
import { registerClient } from "@/lib/mcp/oauth-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/** Claude registers itself here before sign-in (RFC 7591). Only Claude's own return addresses are accepted; nothing is stored. */
export async function POST(request: Request) {
  let body: unknown = null;
  try {
    const text = await request.text();
    if (text.length <= 20_000) body = JSON.parse(text);
  } catch {
    body = null;
  }
  try {
    const r = registerClient(body, signingKey());
    if (!r.ok) return NextResponse.json({ error: r.error, error_description: "Only Claude can connect to this studio." }, { status: 400, headers: NO_STORE });
    return NextResponse.json(
      {
        client_id: r.clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: r.client.name,
        redirect_uris: r.client.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      { status: 201, headers: NO_STORE },
    );
  } catch (e) {
    const status = e instanceof NotConfiguredError ? 503 : 500;
    return NextResponse.json({ error: "server_error" }, { status, headers: NO_STORE });
  }
}
