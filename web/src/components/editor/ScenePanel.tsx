"use client";

import { X } from "lucide-react";
import { Card } from "@/components/ui";
import { wordsFor } from "@/lib/scenes/edit";
import { KIND_LABELS } from "@/lib/scenes/schema";
import { timeLabel } from "@/lib/scenes/ui";
import type { EditCommand } from "@/lib/editor";
import type { SceneData } from "@/lib/editor-core";
import { useEditorView } from "./context";

type Props = {
  scene: SceneData;
  changed: boolean;
  problem: string | null;
  runCmd: (cmd: EditCommand) => Promise<boolean>;
  splitHere: () => void;
  onClose: () => void;
  phone: boolean;
};

/** The selected scene: its number, time and spoken words. */
export function ScenePanel({ scene, changed, problem, onClose }: Props) {
  const view = useEditorView();
  return (
    <Card className="space-y-3" data-testid="scene-panel">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-heading text-lg">Scene {scene.idx}</h2>
          <p className="text-sm text-zinc-500 tabular-nums dark:text-zinc-400">{timeLabel(scene.t0, scene.t1)}</p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{KIND_LABELS[scene.kind] ?? scene.kind}</p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Close the scene panel">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      {changed ? <p className="text-sm text-amber-700 dark:text-amber-300">Changed — not rebuilt yet.</p> : null}
      {problem ? <p className="text-sm text-accent">{problem}</p> : null}
      <blockquote className="border-l-4 border-zinc-200 pl-3 text-sm dark:border-zinc-700" data-testid="scene-words">
        {wordsFor(view.sentences, scene.sentence_from, scene.sentence_to) || "—"}
      </blockquote>
    </Card>
  );
}
