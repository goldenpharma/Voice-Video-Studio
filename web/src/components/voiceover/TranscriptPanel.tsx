"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Copy, Download, Info, Pencil } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Pill, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { splitInParts, wordCount, type TranscriptIssue } from "@/lib/transcript-core";
import { markStep3Action, saveTranscriptAction } from "@/app/(app)/projects/[id]/timings-actions";

export type TranscriptData = { text: string; issues: TranscriptIssue[]; edited: boolean; updatedAt: string; stepDone: boolean; fixedWords?: number };

const ISSUE_ICON = {
  fixed: { Icon: CheckCircle2, cls: "text-green-600" },
  kept: { Icon: Info, cls: "text-zinc-400" },
  check: { Icon: AlertTriangle, cls: "text-amber-500" },
} as const;

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Script tab → Transcript for subtitles (step 3): the clean text for YouTube Auto-sync (rule 14). */
export function TranscriptPanel({ projectId, fileStem, data, readOnly }: { projectId: string; fileStem: string; data: TranscriptData | null; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data?.text ?? "");
  const [pending, start] = useTransition();

  if (!data) {
    return (
      <Card data-testid="transcript-panel">
        <CardTitle>Transcript for subtitles</CardTitle>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Check the voiceover first. The clean transcript for YouTube Auto-sync appears here.</p>
      </Card>
    );
  }

  const parts = splitInParts(data.text, 3);
  const left = data.issues.filter((i) => i.kind === "check").length;

  const doCopy = async (text: string, what: string) => {
    if (await copy(text)) toast(`${what} copied.`);
    else toast("Could not copy. Select the text and copy it by hand.", "error");
  };

  const download = () => {
    const blob = new Blob([data.text + "\n"], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${fileStem}-transcript.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const save = () =>
    start(async () => {
      const r = await saveTranscriptAction(projectId, draft);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Saved.");
      setEditing(false);
      router.refresh();
    });

  const mark = () =>
    start(async () => {
      const r = await markStep3Action(projectId);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Step 3 done.");
      router.refresh();
    });

  return (
    <Card data-testid="transcript-panel">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Transcript for subtitles</CardTitle>
          <CardHint>
            Paste this into YouTube Studio → Subtitles → Auto-sync. {wordCount(data.text).toLocaleString("en-IN")} words{data.edited ? ", edited by hand" : ""}.
          </CardHint>
        </div>
        {data.stepDone ? <Pill tone="green">Step 3 done</Pill> : left ? <Pill tone="amber">{left} to check</Pill> : <Pill tone="grey">Ready</Pill>}
      </div>

      {data.fixedWords ? (
        <p className="mb-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid="caption-fixes-note">
          {data.fixedWords} caption word{data.fixedWords === 1 ? " was" : "s were"} fixed by hand in the editor. They change the captions and the subtitle file only — check this text has them too.
        </p>
      ) : null}

      {data.issues.length ? (
        <ul className="mb-3 space-y-1 text-sm" aria-label="What was fixed" data-testid="transcript-issues">
          {data.issues.map((i, k) => {
            const { Icon, cls } = ISSUE_ICON[i.kind] ?? ISSUE_ICON.kept;
            return (
              <li key={k} className="flex items-start gap-2" data-kind={i.kind}>
                <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", cls)} aria-hidden />
                <span>{i.text}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">Nothing needed fixing.</p>
      )}

      {editing ? (
        <div className="space-y-2">
          <label htmlFor="transcript-edit" className="sr-only">
            Transcript text
          </label>
          <textarea id="transcript-edit" className={cn(inputClass, "min-h-64 w-full font-normal leading-relaxed")} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={save} loading={pending} className="min-h-11">
              Save transcript
            </Button>
            <Button
              variant="ghost"
              className="min-h-11"
              onClick={() => {
                setDraft(data.text);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-zinc-200 p-3 text-sm leading-relaxed dark:border-zinc-700" data-testid="transcript-text" tabIndex={0} aria-label="Clean transcript">
          {data.text}
        </div>
      )}

      {editing ? null : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" className="min-h-11" onClick={() => doCopy(data.text, "Transcript")}>
            <Copy className="h-4 w-4" aria-hidden />
            Copy all
          </Button>
          {parts.length > 1
            ? parts.map((p, k) => (
                <Button key={k} variant="secondary" className="min-h-11" onClick={() => doCopy(p, `Part ${k + 1} of ${parts.length}`)}>
                  <Copy className="h-4 w-4" aria-hidden />
                  Copy part {k + 1} of {parts.length}
                </Button>
              ))
            : null}
          <Button variant="secondary" className="min-h-11" onClick={download}>
            <Download className="h-4 w-4" aria-hidden />
            Download .txt
          </Button>
          {readOnly ? null : (
            <>
              <Button
                variant="ghost"
                className="min-h-11"
                onClick={() => {
                  setDraft(data.text);
                  setEditing(true);
                }}
              >
                <Pencil className="h-4 w-4" aria-hidden />
                Edit
              </Button>
              {data.stepDone ? null : (
                <Button className="min-h-11" onClick={mark} loading={pending}>
                  Mark step 3 done
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
