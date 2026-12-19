"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, Scissors } from "lucide-react";
import { Button, Card, Dialog, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { UploadDrop } from "@/components/voiceover/UploadDrop";
import { captionsAction, exportAction, prepareRecordingAction, reattachAction } from "@/app/(app)/edit-by-text/actions";
import { openShortsSourceAction } from "@/app/(app)/shorts/actions";
import { deleteCountdown } from "@/lib/render-core";
import type { EditorData } from "@/lib/text-edits";
import { EDIT_ACCEPT, EXPIRED_TEXT, PRIVATE_TICK_TEXT, checkEditFile } from "@/lib/text-edits-core";
import { fileFingerprint } from "./fingerprint";

/** Export video: the summary, loudness always on, burned captions off by default, SRT on; the private-details tick. */
export function ExportDialog({ open, onClose, data, summary, onStarted }: { open: boolean; onClose: () => void; data: EditorData; summary: string; onStarted: () => void }) {
  const toast = useToast();
  const [burn, setBurn] = useState(data.captions.burn);
  const [srt, setSrt] = useState(true);
  const needsTick = data.edit.source_kind === "upload" && !data.edit.private_checked_at;
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    if (burn !== data.captions.burn) {
      const c = await captionsAction(data.edit.id, { styleId: data.captions.styleId, options: data.captions.options, burn });
      if (!c.ok) {
        setBusy(false);
        return toast(c.error, "error");
      }
    }
    const r = await exportAction(data.edit.id, { srt, privateChecked: checked });
    setBusy(false);
    if (!r.ok) return toast(r.error, "error");
    toast("Exporting. You can keep editing — the export uses the cuts as they are now.");
    onStarted();
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Export video"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={go} loading={busy} disabled={needsTick && !checked} data-testid="export-start">
            Export
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="font-medium">{summary}</p>
        <label className="flex min-h-11 items-center gap-2 text-zinc-500">
          <input type="checkbox" checked disabled />
          Even out the loudness
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={burn} onChange={(e) => setBurn(e.target.checked)} disabled={!data.captions.styleId || !data.edit.has_video} />
          Burn captions into the video
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={srt} onChange={(e) => setSrt(e.target.checked)} />
          Also give me the subtitle file (SRT)
        </label>
        {needsTick ? (
          <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
            <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => setChecked(e.target.checked)} data-testid="private-tick" />
            <span>{PRIVATE_TICK_TEXT}</span>
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}

/** The latest export: progress while it runs, then the player, downloads and the delete countdown. */
export function ExportResult({ data, onDone }: { data: EditorData; onDone: () => void }) {
  const x = data.exports[0];
  if (!x) return null;
  if (x.status === "exporting" || (x.status === "failed" && x.job)) {
    return <div className="mt-4">{x.job ? <JobProgress key={x.job.id} jobId={x.job.id} initial={x.job} onFinished={onDone} /> : <p className="text-sm text-zinc-500">Exporting…</p>}</div>;
  }
  if (x.status !== "ready") return null;
  const countdown = deleteCountdown(x.expiresAt);
  return (
    <Card className="mt-4" data-testid="export-result">
      <h2 className="font-heading text-lg">Exported video</h2>
      {x.videoUrl ? (
        <>
          <video src={x.videoUrl} controls playsInline preload="metadata" className="mt-2 aspect-video w-full rounded-lg bg-black" />
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={x.videoUrl} download className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
              <Download className="h-4 w-4" aria-hidden /> Download MP4
            </a>
            {x.srtUrl ? (
              <a href={x.srtUrl} download className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
                <Download className="h-4 w-4" aria-hidden /> Download SRT
              </a>
            ) : null}
            <SendToShorts exportId={x.id} />
          </div>
          {countdown ? <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">{countdown} — download it before then.</p> : null}
        </>
      ) : (
        <p className="mt-2 text-sm">This export was deleted by the 10-day cleanup. Export again to get a new copy.</p>
      )}
      <ul className="mt-3 space-y-1 text-sm">
        {x.auto_checks.map((c) => (
          <li key={c.key} className={c.ok ? "text-green-700 dark:text-green-400" : "text-accent"}>
            {c.key === "av_sync" ? "Picture and sound: " : c.key === "loudness" ? "Loudness: " : ""}
            {c.line}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The recording was deleted by the 10-day cleanup: upload the same file to carry on with the saved cuts. */
export function Reattach({ data, onDone }: { data: EditorData; onDone: () => void }) {
  const toast = useToast();
  const [job, setJob] = useState<string | null>(null);
  if (data.edit.source_kind === "render") {
    return <p className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">This video was deleted by the 10-day cleanup. Build it again on the Build tab, then open it here again.</p>;
  }
  return (
    <Card className="mb-4" data-testid="reattach">
      <p className="text-sm">{EXPIRED_TEXT}</p>
      <div className="mt-3">
        <UploadDrop
          label="Upload the same recording"
          hint="The same file as before — your cuts come back"
          accept={EDIT_ACCEPT}
          check={(name, bytes) => {
            const c = checkEditFile(name, bytes);
            return c.ok ? null : c.error;
          }}
          prepare={prepareRecordingAction}
          finish={async (target, file) => {
            const fingerprint = await fileFingerprint(file);
            const r = await reattachAction(data.edit.id, { path: target.path, bytes: file.size, fileName: file.name, fingerprint });
            if (!r.ok) {
              toast(r.error, "error");
              return false;
            }
            if (r.message) toast(r.message);
            if (r.data?.jobId) setJob(r.data.jobId);
            else onDone();
            return true;
          }}
        />
      </div>
      {job ? (
        <div className="mt-3">
          <JobProgress jobId={job} onFinished={onDone} />
        </div>
      ) : null}
    </Card>
  );
}

/** Phase 14: this export becomes a Shorts source (its own words and pauses), then the moments page opens. */
function SendToShorts({ exportId }: { exportId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="secondary"
      loading={pending}
      data-testid="send-to-shorts"
      onClick={() =>
        start(async () => {
          const r = await openShortsSourceAction("export", exportId);
          if (!r.ok || !r.data) return toast(r.ok ? "Could not open Shorts." : r.error, "error");
          router.push(`/shorts/${r.data.sourceId}`);
        })
      }
    >
      <Scissors className="h-4 w-4" aria-hidden /> Send to Shorts
    </Button>
  );
}
