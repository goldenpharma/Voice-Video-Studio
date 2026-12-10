import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

// Phase 16 task 7: "YouTube audit approved" — owner only, typed APPROVED, who and when saved, audit-log entry.

let db: FakeDb;
let saved: Record<string, unknown> = {};
const audits: { member: string | null; action: string; detail: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({
  getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS, ...saved })),
  saveSettings: vi.fn(async (v: Record<string, unknown>) => void Object.assign(saved, v)),
}));
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn(async (member: string | null, action: string, detail: Record<string, unknown>) => void audits.push({ member, action, detail })) }));

const { setAuditApproved, auditSwitchView } = await import("@/lib/audit-switch");
const OWNER = { id: "11111111-1111-4111-8111-111111111111", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { ...OWNER, id: "22222222-2222-4222-8222-222222222222", role: "editor", display_name: "Ravi" } as const;

beforeEach(() => {
  db = new FakeDb();
  db.rows("members").push({ id: OWNER.id, display_name: "Sidfiy", email: "o@x.com" });
  saved = {};
  audits.length = 0;
});

describe("YouTube audit approved switch", () => {
  it("refuses an editor and a missing or wrong confirm word", async () => {
    expect(await setAuditApproved(EDITOR as never, true, "APPROVED")).toEqual({ ok: false, error: "Only the owner can change this." });
    expect(await setAuditApproved(OWNER as never, true, "approved")).toEqual({ ok: false, error: "Type APPROVED to switch it on." });
    expect(await setAuditApproved(OWNER as never, true, "")).toMatchObject({ ok: false });
    expect(saved.audit_approved).toBeUndefined();
    expect(audits).toHaveLength(0);
  });

  it("switches on with APPROVED, saves who and when, writes the audit log; switching off needs no word", async () => {
    expect(await setAuditApproved(OWNER as never, true, " APPROVED ")).toEqual({ ok: true });
    expect(saved).toMatchObject({ audit_approved: true, audit_approved_by: OWNER.id });
    expect(typeof saved.audit_approved_at).toBe("string");
    expect(audits[0]).toEqual({ member: OWNER.id, action: "youtube.audit_changed", detail: { on: true } });
    expect(await auditSwitchView()).toMatchObject({ on: true, by: "Sidfiy" });
    expect(await setAuditApproved(OWNER as never, false, "")).toEqual({ ok: true });
    expect(saved.audit_approved).toBe(false);
    expect(audits[1]!.detail).toEqual({ on: false });
  });
});
