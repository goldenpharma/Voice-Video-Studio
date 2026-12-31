import { NextResponse } from "next/server";
import { originOf } from "@/lib/mcp/oauth";
import { resourceMetadata } from "@/lib/mcp/oauth-core";

export const dynamic = "force-dynamic";

/** Tells Claude where to sign in for the connector (RFC 9728). Holds nothing private. */
export function GET(request: Request) {
  return NextResponse.json(resourceMetadata(originOf(request)), { headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
}
