import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getSecret } from "@/lib/secrets";
import { sendNotification, type NotifyInput } from "@/lib/notify-core";

export type { NotifyInput, NotificationKind } from "@/lib/notify-core";

/** Bell row + optional alert link (auto video A1). Never throws and never logs the link. */
export async function notify(input: NotifyInput): Promise<{ saved: boolean; sent: boolean }> {
  return sendNotification(
    {
      async insert(row) {
        const { error } = await studioDb().from("notifications").insert(row);
        if (error) throw new Error("Could not save the notification");
      },
      async webhookUrl() {
        return (await getSecret("notify_webhook_url").catch(() => null)) || null;
      },
    },
    input,
  );
}

export type NotificationView = { id: string; kind: string; title: string; body: string; projectId: string | null; runId: string | null; read: boolean; createdAt: string };

type Row = { id: string; kind: string; title: string; body: string; project_id: string | null; run_id: string | null; read_at: string | null; created_at: string; member_id: string | null };

/** The member's notifications (the owner also sees the ones for the owner), newest first. Empty if the table is missing. */
export async function listNotifications(member: { id: string; role: "owner" | "editor" }, limit = 20): Promise<{ items: NotificationView[]; unread: number }> {
  let q = studioDb().from("notifications").select("id, kind, title, body, project_id, run_id, read_at, created_at, member_id");
  q = member.role === "owner" ? q.or(`member_id.is.null,member_id.eq.${member.id}`) : q.eq("member_id", member.id);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(limit);
  if (error) return { items: [], unread: 0 };
  const rows = (data ?? []) as Row[];
  return {
    items: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, projectId: r.project_id, runId: r.run_id, read: Boolean(r.read_at), createdAt: r.created_at })),
    unread: rows.filter((r) => !r.read_at).length,
  };
}

/** Marks the member's notifications read (one, or all when id is omitted). */
export async function markNotificationsRead(member: { id: string; role: "owner" | "editor" }, id?: string): Promise<void> {
  let q = studioDb().from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
  q = member.role === "owner" ? q.or(`member_id.is.null,member_id.eq.${member.id}`) : q.eq("member_id", member.id);
  if (id) q = q.eq("id", id);
  await q;
}
