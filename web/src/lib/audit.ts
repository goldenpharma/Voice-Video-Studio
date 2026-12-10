import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { sanitizeDetail, type AuditAction } from "@/lib/audit-core";

export type { AuditAction } from "@/lib/audit-core";

/** Writes one audit row. Never throws: a failed audit write must not undo the owner's action. */
export async function writeAudit(memberId: string | null, action: AuditAction, detail: Record<string, unknown> = {}): Promise<void> {
  try {
    await studioDb().from("audit_log").insert({ member_id: memberId, action, detail: sanitizeDetail(detail) });
  } catch {
    // deliberately silent: no details are logged
  }
}
