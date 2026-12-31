import { NextResponse } from "next/server";
import { logError } from "@/lib/log";
import { connectorMember, originOf } from "@/lib/mcp/oauth";
import { unauthorizedHeader } from "@/lib/mcp/oauth-core";
import { handleBody } from "@/lib/mcp/protocol";
import { studioTools } from "@/lib/mcp/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * The Claude connector (remote MCP server). Claude signs in as a studio member first; every call then runs
 * as that member through the same code as the website's buttons. One plain answer per call, no open streams.
 */
export async function POST(request: Request) {
  const origin = originOf(request);
  let member;
  try {
    member = await connectorMember(request);
  } catch (e) {
    logError("mcp.auth", e);
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "The studio is not set up for this yet." } }, { status: 503, headers: NO_STORE });
  }
  if (!member) {
    return NextResponse.json(
      { error: "invalid_token", error_description: "Sign in to Sidfiy Studio to use this connector." },
      { status: 401, headers: { ...NO_STORE, "www-authenticate": unauthorizedHeader(origin) } },
    );
  }
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 1_000_000) throw new Error("too big");
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: NO_STORE });
  }
  const answer = await handleBody(body, studioTools(origin), member, (name, e) => logError("mcp.tool", e, { tool: name }));
  if (answer === null) return new NextResponse(null, { status: 202, headers: NO_STORE });
  return NextResponse.json(answer, { headers: NO_STORE });
}

const notAllowed = () => new NextResponse(null, { status: 405, headers: { allow: "POST" } });
export const GET = notAllowed;
export const DELETE = notAllowed;
