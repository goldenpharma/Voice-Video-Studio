"use client";

import { useId, useState, useTransition } from "react";
import { Eye, EyeOff, UserPlus } from "lucide-react";
import { Button, Card, Dialog, EmptyState, Pill, TextField, inputClass, useToast } from "@/components/ui";
import type { Member } from "@/lib/members";
import { addMemberAction, changeRoleAction, removeMemberAction } from "./actions";

/** Temporary password, hidden by default, with an eye button to show it (so it can be read out to the new member). */
function PasswordField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error: string | null }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        Temporary password
      </label>
      <div className="relative">
        <input
          id={id}
          type={shown ? "text" : "password"}
          autoComplete="new-password"
          aria-invalid={error ? true : undefined}
          className={`${inputClass} pr-12`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          onClick={() => setShown((x) => !x)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          {shown ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      </div>
      {error ? <p className="mt-1 text-sm text-accent">{error}</p> : <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Used only if this email has no login yet. At least 10 characters.</p>}
    </div>
  );
}

function AddMemberDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: "", email: "", role: "editor" as "owner" | "editor", tempPassword: "" });
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await addMemberAction(form);
      if (r.ok) {
        toast(r.message ?? "Member added.");
        setForm({ name: "", email: "", role: "editor", tempPassword: "" });
        onClose();
      } else setError({ field: r.field, text: r.error });
    });

  const err = (f: string) => (error?.field === f ? error.text : null);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add member"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={pending}>
            Add member
          </Button>
        </>
      }
    >
      <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={err("name")} />
      <TextField
        label="Email"
        type="email"
        value={form.email}
        onChange={(e) => setForm({ ...form, email: e.target.value })}
        error={err("email")}
      />
      <div>
        <label htmlFor="member-role" className="mb-1 block text-sm font-medium">
          Role
        </label>
        <select
          id="member-role"
          className={inputClass}
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as "owner" | "editor" })}
        >
          <option value="editor">Editor</option>
          <option value="owner">Owner</option>
        </select>
      </div>
      <PasswordField
        value={form.tempPassword}
        onChange={(v) => setForm({ ...form, tempPassword: v })}
        error={err("tempPassword")}
      />
      {error && !error.field ? <p className="text-sm text-accent">{error.text}</p> : null}
    </Dialog>
  );
}

function MemberCard({ member, isMe }: { member: Member; isMe: boolean }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [demoteSelf, setDemoteSelf] = useState(false);
  const [pending, start] = useTransition();
  const name = member.display_name || member.email;

  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setConfirm(false);
      setDemoteSelf(false);
      if (r.ok) toast(r.message ?? "Done.");
      else toast(r.error ?? "Could not do that.", "error");
    });

  return (
    <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate font-medium">
          {name}
          {isMe ? <span className="text-zinc-500 dark:text-zinc-400"> (you)</span> : null}
        </p>
        <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{member.email}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Pill tone={member.role === "owner" ? "indigo" : "grey"}>{member.role === "owner" ? "Owner" : "Editor"}</Pill>
          <Pill tone={member.active ? "green" : "grey"}>{member.active ? "Active" : "Removed"}</Pill>
        </div>
      </div>
      {member.active ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            loading={pending}
            onClick={() =>
              // Making yourself an editor locks you out of Settings, so ask first.
              isMe && member.role === "owner" ? setDemoteSelf(true) : run(() => changeRoleAction(member.id, member.role === "owner" ? "editor" : "owner"))
            }
          >
            {member.role === "owner" ? "Make editor" : "Make owner"}
          </Button>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            Remove
          </Button>
        </div>
      ) : null}
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Remove member"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={pending} onClick={() => run(() => removeMemberAction(member.id))}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm">
          Remove {name} from the studio? They will not be able to sign in.
        </p>
      </Dialog>
      <Dialog
        open={demoteSelf}
        onClose={() => setDemoteSelf(false)}
        title="Make yourself an editor?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDemoteSelf(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={pending} onClick={() => run(() => changeRoleAction(member.id, "editor"))}>
              Make me an editor
            </Button>
          </>
        }
      >
        <p className="text-sm">You will lose Settings, keys, budget and members straight away. Another owner would have to make you owner again.</p>
      </Dialog>
    </Card>
  );
}

export function TeamTab({ members, myMemberId }: { members: Member[]; myMemberId: string }) {
  const [adding, setAdding] = useState(false);
  return (
    <div>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setAdding(true)}>
          <UserPlus className="h-4 w-4" aria-hidden />
          Add member
        </Button>
      </div>
      {members.length === 0 ? (
        <EmptyState text="No members yet. Add your first editor." />
      ) : (
        <div className="space-y-3">
          {members.map((m) => (
            <MemberCard key={m.id} member={m} isMe={m.id === myMemberId} />
          ))}
        </div>
      )}
      <AddMemberDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
