/** Audit entries never hold key values or passwords. */

export type AuditAction =
  | "key.saved"
  | "key.removed"
  | "budget.changed"
  | "files.keep_changed"
  | "member.added"
  | "member.removed"
  | "member.role_changed"
  | "cleanup.run"
  | "youtube.audit_changed"
  | "price.changed"
  | "selftest.started";

const BLOCKED = /(value|password|secret|token|cipher|plain|auth_tag|iv)$/i;

export function sanitizeDetail(detail: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (BLOCKED.test(k)) continue;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) out[k] = sanitizeDetail(v as Record<string, unknown>);
    else if (typeof v === "string" && v.length > 200) out[k] = `${v.slice(0, 200)}…`;
    else out[k] = v;
  }
  return out;
}
