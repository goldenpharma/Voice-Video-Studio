"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, Pill, useToast } from "@/components/ui";
import { inputClass } from "@/components/ui/Field";
import { formatDateTime } from "@/lib/format";
import type { AuditSwitchView } from "@/lib/audit-switch";
import { setAuditApprovedAction } from "./audit-actions";

const HOW_TO_APPLY = [
  "Open the YouTube API Services audit and quota extension form (search “YouTube API Services Audit and Quota Extension Form”).",
  "Sign in with the Google account that owns the studio's Google Cloud project.",
  "Describe the studio: a private tool for your own channels that uploads your own videos, scheduled and private until publish time.",
  "Add screenshots of the Schedule screen and the Google sign-in screen, and the app's privacy policy link if asked.",
  "Wait for Google's email (usually a few weeks). Only then switch this on.",
];

/** Settings → About → "YouTube audit approved" (rule 15). Typing APPROVED is checked again on the server. */
export function AuditSwitch({ data }: { data: AuditSwitchView }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(on: boolean) {
    setBusy(true);
    const r = await setAuditApprovedAction(on, typed);
    setBusy(false);
    if (!r.ok) {
      toast(r.error, "error");
      return;
    }
    toast(r.message ?? "Saved.");
    setOpen(false);
    setTyped("");
    router.refresh();
  }

  return (
    <div className="mt-3 space-y-3 text-sm" data-testid="audit-switch">
      <div className="flex flex-wrap items-center gap-2">
        <span>YouTube audit approved:</span>
        <Pill tone={data.on ? "green" : "grey"}>{data.on ? "Yes" : "No"}</Pill>
      </div>
      {data.at ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400" data-testid="audit-who">
          Switched {data.on ? "on" : "off"} by {data.by ?? "the owner"} on {formatDateTime(data.at)}.
        </p>
      ) : null}
      <p className="text-zinc-600 dark:text-zinc-400">
        {data.on ? "Direct upload is on: Schedule uploads the video to YouTube as private with a publish time." : "Until this is on, uploads use the YouTube Studio hand-off."}
      </p>
      {data.on ? (
        <Button variant="secondary" loading={busy} onClick={() => save(false)} className="w-full sm:w-auto" data-testid="audit-off">
          Switch off
        </Button>
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)} className="w-full sm:w-auto" data-testid="audit-on">
          Switch on…
        </Button>
      )}
      <details>
        <summary className="min-h-11 cursor-pointer py-2 font-medium text-indigo-600 dark:text-indigo-400">How to apply for the audit</summary>
        <ol className="list-decimal space-y-1 pl-5 text-zinc-600 dark:text-zinc-400">
          {HOW_TO_APPLY.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ol>
      </details>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Switch on direct upload?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" disabled={typed.trim() !== "APPROVED"} loading={busy} onClick={() => save(true)} data-testid="audit-confirm">
              Switch on
            </Button>
          </>
        }
      >
        <p className="text-sm">Only switch this on after Google has approved the API audit. Before approval, videos uploaded by the app are locked private forever.</p>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Type APPROVED to confirm</span>
          <input className={inputClass} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" data-testid="audit-typed" />
        </label>
      </Dialog>
    </div>
  );
}
