"use client";

import { useTransition } from "react";
import { FileAudio } from "lucide-react";
import { Button, Card, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { formatBytes, formatExpiresIn } from "@/lib/format";
import type { ProjectFile } from "@/lib/projects";
import { fileLinkAction } from "../actions";

const KIND_LABELS: Record<string, string> = { voiceover: "Voiceover" };

export function FilesCard({ files, now }: { files: ProjectFile[]; now: string }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const open = (id: string) =>
    start(async () => {
      const r = await fileLinkAction(id);
      if (r.ok && r.data) window.open(r.data.url, "_blank", "noopener");
      else if (!r.ok) toast(r.error, "error");
    });
  return (
    <Card>
      <h2 className="font-heading text-xl">Files</h2>
      {files.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">No files yet. Voiceovers, pictures and videos appear here, each kept for 24 hours.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {files.map((f) => {
            const exp = formatExpiresIn(f.expires_at, new Date(now));
            return (
              <li key={f.id} className="flex items-center gap-3">
                <FileAudio className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {KIND_LABELS[f.kind] ?? f.kind.replace(/_/g, " ")}
                    {f.bytes ? <span className="font-normal text-zinc-500 dark:text-zinc-400"> · {formatBytes(f.bytes)}</span> : null}
                  </p>
                  {exp ? <p className={cn("text-xs", exp.soon ? "text-amber-600 dark:text-amber-400" : "text-zinc-500 dark:text-zinc-400")}>{exp.text}</p> : null}
                </div>
                <Button variant="ghost" size="sm" disabled={pending} onClick={() => open(f.id)}>
                  Open
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
