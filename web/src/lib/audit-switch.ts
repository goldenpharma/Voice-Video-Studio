import "server-only";
import { getSettings, saveSettings } from "@/lib/settings";
import { writeAudit } from "@/lib/audit";
import { studioDb } from "@/lib/supabase/service";
import type { Member } from "@/lib/members";

/**
 * Settings → About → "YouTube audit approved" (rule 15, owner only). Until it is on, every upload is a YouTube Studio
 * hand-off and the direct-upload job is refused by the server (lib/jobs). Switching it on needs the word APPROVED
 * typed; who switched it and when are saved and written to the audit log.
 */

export const AUDIT_CONFIRM_WORD = "APPROVED";

export type AuditSwitchView = { on: boolean; by: string | null; at: string | null };

export async function setAuditApproved(member: Member, on: boolean, typed: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can change this." };
  if (on && String(typed ?? "").trim() !== AUDIT_CONFIRM_WORD) return { ok: false, error: `Type ${AUDIT_CONFIRM_WORD} to switch it on.` };
  const now = new Date().toISOString();
  await saveSettings({ audit_approved: on, audit_approved_by: member.id, audit_approved_at: now }, member.user_id ?? null);
  await writeAudit(member.id, "youtube.audit_changed", { on });
  return { ok: true };
}

export async function auditSwitchView(): Promise<AuditSwitchView> {
  const s = await getSettings();
  let by: string | null = null;
  if (s.audit_approved_by) {
    const { data } = await studioDb().from("members").select("display_name, email").eq("id", s.audit_approved_by).maybeSingle();
    const m = data as { display_name?: string | null; email?: string | null } | null;
    by = m?.display_name || m?.email || null;
  }
  return { on: s.audit_approved, by, at: s.audit_approved_at };
}
