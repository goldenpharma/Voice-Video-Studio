import { NextResponse, type NextRequest } from "next/server";
import { apiMember } from "@/lib/api-member";
import { usageCsv } from "@/lib/usage";
import { istMonthKey, isMonthKey } from "@/lib/usage-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID = /^[0-9a-f-]{36}$/i;

/** "Download CSV" of every paid action in a month (owner only; editors get 403). */
export async function GET(request: NextRequest) {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  if (me.role !== "owner") return NextResponse.json({ ok: false, error: "owner_only" }, { status: 403 });
  const q = request.nextUrl.searchParams;
  const month = isMonthKey(q.get("month")) ? (q.get("month") as string) : istMonthKey();
  const meter = q.get("meter");
  const service = q.get("service");
  const project = q.get("project");
  const member = q.get("member");
  try {
    const csv = await usageCsv(month, {
      meter: meter === "paid" || meter === "claude" ? meter : undefined,
      service: service && /^[a-z_]{2,20}$/.test(service) ? service : undefined,
      project: project && ID.test(project) ? project : undefined,
      member: member && ID.test(member) ? member : undefined,
    });
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="studio-spending-${month}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ ok: false, error: "read_failed" }, { status: 500 });
  }
}
