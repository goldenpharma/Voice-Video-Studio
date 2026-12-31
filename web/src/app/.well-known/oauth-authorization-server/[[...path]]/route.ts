import { NextResponse } from "next/server";
import { originOf } from "@/lib/mcp/oauth";
import { serverMetadata } from "@/lib/mcp/oauth-core";

export const dynamic = "force-dynamic";

/** The connector's sign-in addresses (RFC 8414). Holds nothing private. */
export function GET(request: Request) {
  return NextResponse.json(serverMetadata(originOf(request)), { headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
}
