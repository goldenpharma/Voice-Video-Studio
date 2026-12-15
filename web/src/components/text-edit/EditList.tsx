"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileVideo, Trash2 } from "lucide-react";
import { Button, Card, EmptyState, NotConnected, Pill, useToast, type PillTone } from "@/components/ui";
import { UploadDrop } from "@/components/voiceover/UploadDrop";
import { JobProgress } from "@/components/jobs/JobProgress";
import { addRecordingAction, deleteEditAction, prepareRecordingAction } from "@/app/(app)/edit-by-text/actions";
import { formatAgo } from "@/lib/format";
import { clock, deleteCountdown } from "@/lib/render-core";
import { EDIT_ACCEPT, LANGUAGES, STATUS_TEXT, checkEditFile, type EditLanguage, type EditStatus } from "@/lib/text-edits-core";
import { fileFingerprint } from "./fingerprint";

export type EditCardData = {
  id: string;
  name: string;
  duration: number | null;
  status: EditStatus;
  savedAt: string;
  expiresAt: string | null;
  expired: boolean;
  fromVideo: boolean;
};

const TONE: Record<EditStatus, PillTone> = { reading: "indigo", ready: "green", exporting: "indigo", exported: "green", failed: "red" };

export function EditList({ cards, workerOn, isOwner }: { cards: EditCardData[]; workerOn: boolean; isOwner: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [language, setLanguage] = useState<EditLanguage>("en-US");
  const [reading, setReading] = useState<{ editId: string; jobId: string } | null>(null);

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="font-heading text-xl">Upload a recording</h2>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">A screen recording or any video (MP4, MOV, WebM, MKV), or sound only (MP3, WAV, M4A). Up to 2 GB.</p>
        {!workerOn ? <NotConnected className="mt-3" isOwner={isOwner} what="Worker" /> : null}
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Language spoken</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {LANGUAGES.map((l) => (
              <label key={l.value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 px-3 text-sm dark:border-zinc-700">
                <input type="radio" name="edit-language" value={l.value} checked={language === l.value} onChange={() => setLanguage(l.value)} />
                {l.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4">
          <UploadDrop
            label="Choose or drop a recording"
            hint="MP4, MOV, WebM, MKV, MP3, WAV or M4A — up to 2 GB"
            accept={EDIT_ACCEPT}
            check={(name, bytes) => {
              const c = checkEditFile(name, bytes);
              return c.ok ? null : c.error;
            }}
            prepare={prepareRecordingAction}
            finish={async (target, file) => {
              const fingerprint = await fileFingerprint(file);
              const r = await addRecordingAction({ path: target.path, bytes: file.size, fileName: file.name, language, fingerprint });
              if (!r.ok) {
                toast(r.error, "error");
                return false;
              }
              if (r.message) toast(r.message, r.data?.jobId ? "ok" : "error");
              if (r.data?.jobId) setReading({ editId: r.data.editId, jobId: r.data.jobId });
              router.refresh();
              return true;
            }}
          />
        </div>
        {reading ? (
          <div className="mt-4">
            <JobProgress
              jobId={reading.jobId}
              onFinished={(j) => {
                if (j.status === "done") router.push(`/edit-by-text/${reading.editId}`);
                else router.refresh();
              }}
            />
          </div>
        ) : null}
      </Card>

      <section aria-labelledby="recent-edits">
        <h2 id="recent-edits" className="font-heading text-xl">
          Recent edits
        </h2>
        {cards.length === 0 ? (
          <EmptyState className="mt-3" icon={<FileVideo className="h-7 w-7" aria-hidden />} text="No recordings yet. Upload a screen recording or a video to start." />
        ) : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((c) => (
              <li key={c.id}>
                <EditCard card={c} onDeleted={() => router.refresh()} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function EditCard({ card, onDeleted }: { card: EditCardData; onDeleted: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const countdown = card.expired ? "Recording deleted by the 10-day cleanup" : deleteCountdown(card.expiresAt);
  return (
    <Card className="flex h-full flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <Link href={`/edit-by-text/${card.id}`} className="min-w-0 break-words font-medium text-indigo-700 hover:underline dark:text-indigo-300">
          {card.name}
        </Link>
        <Pill tone={TONE[card.status]}>{STATUS_TEXT[card.status]}</Pill>
      </div>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        {card.duration ? clock(card.duration) : "Length not known yet"} · saved {formatAgo(card.savedAt)}
        {card.fromVideo ? " · built video" : ""}
      </p>
      {countdown ? <p className="text-xs text-zinc-500 dark:text-zinc-400">{countdown}</p> : null}
      <div className="mt-auto flex flex-wrap gap-2 pt-2">
        <Link href={`/edit-by-text/${card.id}`} className="inline-flex min-h-11 items-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
          Open
        </Link>
        <Button
          variant="ghost"
          className="min-w-11"
          aria-label={`Delete ${card.name}`}
          loading={busy}
          onClick={async () => {
            if (!window.confirm(`Delete “${card.name}”? The words and cuts are removed too.`)) return;
            setBusy(true);
            const r = await deleteEditAction(card.id);
            setBusy(false);
            toast(r.ok ? (r.message ?? "Deleted.") : r.error, r.ok ? "ok" : "error");
            if (r.ok) onDeleted();
          }}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </Card>
  );
}
