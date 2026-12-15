import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { sceneThumbUrl } from "@/lib/editor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Phase 12: one scene's small frame on the editor's timeline. The strip asks for each picture only when it scrolls
 * into view, so a 600-scene video does not sign 600 links up front. Members only; deleted by the 10-day cleanup like any build.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; sceneId: string }> }) {
  const me = await apiMember();
  if (!me) return new NextResponse(null, { status: 401 });
  const { id, sceneId } = await params;
  if (!UUID.test(id) || !UUID.test(sceneId)) return new NextResponse(null, { status: 404 });
  try {
    const url = await sceneThumbUrl(id, sceneId);
    if (!url) return new NextResponse(null, { status: 404 });
    return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, max-age=1800" } });
  } catch {
    return new NextResponse(null, { status: 500 });
  }
}
