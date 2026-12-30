import { logError } from "@/lib/log";
import { NextResponse, type NextRequest } from "next/server";
import { handleDownloadUrl } from "@/lib/worker-callbacks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Worker callback (HMAC-signed, no login). The body is read raw so the signature covers exactly what was sent. */
export async function POST(request: NextRequest) {
  const raw = await request.text();
  try {
    const r = await handleDownloadUrl(raw, request.headers);
    return NextResponse.json(r.body, { status: r.status });
  } catch (e) {
    logError("worker.download-url", e);
    return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  }
}
