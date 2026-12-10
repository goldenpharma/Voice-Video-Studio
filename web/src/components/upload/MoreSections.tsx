"use client";

import { useEffect, useState, useTransition, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Download, X } from "lucide-react";
import { Button, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { PackView } from "@/lib/upload-pack";
import { TAGS_CHARS_MAX, TAGS_MAX, TAGS_MIN, checkTags, cleanTag, cleanTags, tagString } from "@/lib/upload/description";
import { contentLine } from "@/lib/upload/pack-core";
import { packSrtAction, savePackAction, setAlteredAction, suggestBitsAction } from "@/app/(app)/projects/[id]/upload-actions";
import { CopyButton, Problems } from "./pack-ui";
import { Suggest } from "./Suggest";
import { BitsProgress, type BitsRun } from "./BitsProgress";

type Common = { data: PackView; isOwner: boolean; readOnly: boolean };

// ---------------------------------------------------------------- D. Tags

export function TagsSection({ data, isOwner, readOnly, bits, setBits }: Common & { bits: BitsRun | null; setBits: (b: BitsRun) => void }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [tags, setTags] = useState<string[]>(data.tags);
  const [draft, setDraft] = useState("");
  // Only a change to the saved tags (Save, or a Claude run) replaces the chips; a refresh for another section does not.
  const savedTags = JSON.stringify(data.tags);
  useEffect(() => setTags(JSON.parse(savedTags) as string[]), [savedTags]);

  const check = checkTags(tags);
  const content = contentLine(tags);
  const add = (raw: string) => {
    const parts = raw.split(",").map(cleanTag).filter(Boolean);
    if (parts.length) setTags((t) => cleanTags([...t, ...parts]));
    setDraft("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add(draft);
    } else if (e.key === "Backspace" && !draft && tags.length) setTags((t) => t.slice(0, -1));
  };
  const save = () =>
    start(async () => {
      const r = await savePackAction(data.projectId, { tags: cleanTags([...tags, ...(draft.trim() ? [draft] : [])]) });
      if (!r.ok) return toast(r.error, "error");
      setDraft("");
      toast("Tags saved.");
      router.refresh();
    });
  const countBad = check.count < TAGS_MIN || check.count > TAGS_MAX;

  return (
    <div className="space-y-3" data-testid="pack-tags">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className={cn("tabular-nums", countBad ? "font-medium text-accent" : "text-zinc-500 dark:text-zinc-400")} data-testid="tags-count">
          {check.count} tags ({TAGS_MIN}–{TAGS_MAX})
        </span>
        <span className={cn("tabular-nums", check.chars >= TAGS_CHARS_MAX ? "font-medium text-accent" : "text-zinc-500 dark:text-zinc-400")} data-testid="tags-chars">
          {check.chars} / {TAGS_CHARS_MAX} characters
        </span>
      </div>
      <div className="flex flex-wrap gap-2 rounded-lg border border-zinc-300 p-2 dark:border-zinc-700">
        {tags.map((t) => (
          <span key={t} className="inline-flex max-w-full items-center gap-1 rounded-full bg-zinc-100 py-1 pl-3 pr-1 text-sm dark:bg-zinc-800" data-testid="tag-chip">
            <span className="break-all">{t}</span>
            {!readOnly ? (
              <button type="button" className="-my-1.5 inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-zinc-200 dark:hover:bg-zinc-700" aria-label={`Remove tag ${t}`} onClick={() => setTags((x) => x.filter((y) => y !== t))}>
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </span>
        ))}
        {!readOnly ? (
          <input
            className="min-h-11 min-w-[10rem] flex-1 bg-transparent px-2 text-base focus:outline-none sm:text-sm"
            value={draft}
            maxLength={200}
            placeholder="Type a tag and press Enter"
            aria-label="Add a tag"
            onChange={(e) => (e.target.value.includes(",") ? add(e.target.value) : setDraft(e.target.value))}
            onKeyDown={onKey}
            onBlur={() => draft.trim() && add(draft)}
            data-testid="tag-input"
          />
        ) : null}
      </div>
      <Problems items={[...check.problems, ...(content ? [content] : [])]} testId="tags-problems" />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button onClick={save} loading={pending} disabled={readOnly} className="w-full sm:w-auto" data-testid="tags-save">
          Save tags
        </Button>
        <CopyButton text={tagString(tags)} label="Copy tags" what="Tags" testId="copy-tags" />
      </div>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">Copy tags gives one line with commas, ending with a comma so the last tag sticks in YouTube Studio.</p>
      <Suggest inr={data.claude.bitsInr} connected={data.claude.connected} isOwner={isOwner} disabled={readOnly} run={() => suggestBitsAction(data.projectId, "tags")} onStarted={(id) => setBits({ jobId: id, want: "tags" })} testId="tags-suggest" />
      <BitsProgress data={data} bits={bits} want="tags" />
    </div>
  );
}

// ---------------------------------------------------------------- E. Pinned comment

export function PinnedSection({ data, isOwner, readOnly, bits, setBits }: Common & { bits: BitsRun | null; setBits: (b: BitsRun) => void }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [text, setText] = useState(data.pinned);
  useEffect(() => setText(data.pinned), [data.pinned]);
  const content = contentLine([text]);
  const save = () =>
    start(async () => {
      const r = await savePackAction(data.projectId, { pinned: text });
      if (!r.ok) return toast(r.error, "error");
      toast("Pinned comment saved.");
      router.refresh();
    });
  return (
    <div className="space-y-3" data-testid="pack-pinned">
      {data.pinnedFromPrompt ? <p className="text-xs text-zinc-500 dark:text-zinc-400">This is the exact test prompt from the video&apos;s prompt scene, word for word.</p> : null}
      <label htmlFor="pack-pinned" className="sr-only">
        Pinned comment
      </label>
      <textarea id="pack-pinned" rows={4} className={cn(inputClass, "py-2")} value={text} disabled={readOnly} maxLength={10000} onChange={(e) => setText(e.target.value)} data-testid="pinned-text" />
      <Problems items={content ? [content] : []} />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button onClick={save} loading={pending} disabled={readOnly} className="w-full sm:w-auto" data-testid="pinned-save">
          Save pinned comment
        </Button>
        <CopyButton text={text} label="Copy" what="Pinned comment" testId="copy-pinned" />
      </div>
      {!data.pinnedFromPrompt ? (
        <>
          <Suggest inr={data.claude.bitsInr} connected={data.claude.connected} isOwner={isOwner} disabled={readOnly} run={() => suggestBitsAction(data.projectId, "pinned")} onStarted={(id) => setBits({ jobId: id, want: "pinned" })} testId="pinned-suggest" />
          <BitsProgress data={data} bits={bits} want="pinned" />
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- F. Subtitles transcript

export function TranscriptSection({ data, fileStem }: { data: PackView; fileStem: string }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const srt = () =>
    start(async () => {
      const r = await packSrtAction(data.projectId);
      if (!r.ok || !r.data) return toast(r.ok ? "Could not make the SRT." : r.error, "error");
      const url = URL.createObjectURL(new Blob([r.data.text], { type: "application/x-subrip" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileStem}.srt`;
      a.click();
      URL.revokeObjectURL(url);
    });
  return (
    <div className="space-y-3" data-testid="pack-transcript">
      <p className="text-sm">Paste this in YouTube Studio → Subtitles → Add → Auto-sync. Auto-sync opens 15–60 minutes after upload.</p>
      {data.transcript ? (
        <>
          <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-200 bg-zinc-50 p-3 font-sans text-sm dark:border-zinc-800 dark:bg-zinc-950" data-testid="transcript-text">
            {data.transcript}
          </pre>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap" data-testid="transcript-parts">
            {data.transcriptParts.map((p, k) => (
              <CopyButton key={k} text={p} label={`Copy part ${k + 1} of ${data.transcriptParts.length}`} what={`Part ${k + 1}`} testId={`copy-part-${k + 1}`} />
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-accent">Make the clean transcript in Script → Transcript first.</p>
      )}
      <button type="button" className="inline-flex min-h-11 items-center gap-1 text-xs text-zinc-500 underline underline-offset-2 hover:text-zinc-700 dark:text-zinc-400" onClick={srt} disabled={pending} data-testid="srt-anyway">
        <Download className="h-3 w-3" aria-hidden /> Download SRT anyway
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- G. YouTube settings

export function SettingsSection({ data, isOwner, readOnly }: Common) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const s = data.settings;
  const [reason, setReason] = useState("");
  const setAltered = (value: boolean | null) =>
    start(async () => {
      const r = await setAlteredAction(data.projectId, value, reason);
      if (!r.ok) return toast(r.error, "error");
      toast("Saved.");
      router.refresh();
    });
  const markAi = (on: boolean) =>
    start(async () => {
      const r = await savePackAction(data.projectId, { narrationIsAi: on });
      if (!r.ok) return toast(r.error, "error");
      router.refresh();
    });
  const rows: [string, string][] = [
    ["Video language", s.language],
    ["Made for kids", s.madeForKids ? "Yes" : "No"],
    ["Altered or synthetic content", s.altered.text],
    ["Comments", s.comments],
    ["Category", s.category],
  ];
  return (
    <div className="space-y-3" data-testid="pack-settings">
      <dl className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
        {rows.map(([k, v]) => (
          <div key={k} className="flex flex-wrap justify-between gap-2 px-3 py-2">
            <dt className="text-zinc-500 dark:text-zinc-400">{k}</dt>
            <dd className="font-medium" data-testid={`setting-${k.split(" ")[0]!.toLowerCase()}`}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">The video is declared as AI-made here when it is uploaded; nothing is written on the frames.</p>
      {s.altered.switchable && s.voiceSource === "upload" ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={s.narrationIsAi} disabled={readOnly || pending || (s.narrationIsAi && !isOwner)} onChange={(e) => markAi(e.target.checked)} data-testid="narration-is-ai" />
          The uploaded narration is an AI voice
          {s.narrationIsAi && !isOwner ? <span className="text-xs text-zinc-500 dark:text-zinc-400">(only the owner can untick this)</span> : null}
        </label>
      ) : null}
      {s.altered.switchable && isOwner ? (
        <div className="space-y-2 rounded-lg border border-dashed border-zinc-300 p-3 dark:border-zinc-700" data-testid="altered-switch">
          <p className="text-sm font-medium">Owner only: altered content</p>
          <input className={inputClass} placeholder="Reason (optional)" value={reason} maxLength={300} disabled={readOnly} onChange={(e) => setReason(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button variant={s.altered.auto ? "primary" : "secondary"} size="sm" disabled={readOnly || pending} onClick={() => setAltered(null)}>
              Automatic
            </Button>
            <Button variant={!s.altered.auto && s.altered.value ? "primary" : "secondary"} size="sm" disabled={readOnly || pending} onClick={() => setAltered(true)}>
              Yes
            </Button>
            <Button variant={!s.altered.auto && !s.altered.value ? "primary" : "secondary"} size="sm" disabled={readOnly || pending} onClick={() => setAltered(false)}>
              No
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
