"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MessageSquare, MoreVertical } from "lucide-react";
import { Button, Dialog, TextField, useToast } from "@/components/ui";
import { formatAgo } from "@/lib/format";
import { stepLine, type ProjectStatus } from "@/lib/steps-core";
import { archiveProjectAction, renameProjectAction } from "@/app/(app)/projects/actions";
import { ProjectThumb } from "./ProjectThumb";
import { StatusPill } from "./StatusPill";

export type CardData = {
  id: string;
  title: string;
  status: ProjectStatus;
  currentStep: number;
  updatedAt: string;
  archived: boolean;
  channel: { slug: string; name: string };
  /** Unresolved editor notes (Phase 12). */
  notes?: number;
};

/** Menu shared by the Home card and the project top bar: Rename and Archive / Restore. */
export function useProjectMenu(project: { id: string; title: string; archived: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [dialog, setDialog] = useState<null | "rename" | "archive">(null);
  const [title, setTitle] = useState(project.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const rename = () =>
    start(async () => {
      const r = await renameProjectAction(project.id, title);
      if (!r.ok) return setError(r.error);
      setDialog(null);
      toast("Renamed.");
      router.refresh();
    });
  const archive = (to: boolean) =>
    start(async () => {
      const r = await archiveProjectAction(project.id, to);
      setDialog(null);
      if (!r.ok) return toast(r.error, "error");
      toast(to ? "Archived." : "Restored.");
      router.refresh();
    });

  const dialogs = (
    <>
      <Dialog
        open={dialog === "rename"}
        onClose={() => setDialog(null)}
        title="Rename video"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button loading={pending} onClick={rename}>
              Save
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            rename();
          }}
        >
          <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} error={error} maxLength={200} />
        </form>
      </Dialog>
      <Dialog
        open={dialog === "archive"}
        onClose={() => setDialog(null)}
        title="Archive this video?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={pending} onClick={() => archive(true)}>
              Archive
            </Button>
          </>
        }
      >
        <p className="text-sm">It is hidden from Home. Turn on “Show archived” to find it and restore it. Nothing is deleted.</p>
      </Dialog>
    </>
  );

  return {
    openRename: () => {
      setTitle(project.title);
      setError(null);
      setDialog("rename");
    },
    openArchive: () => setDialog("archive"),
    restore: () => archive(false),
    pending,
    dialogs,
  };
}

export function MenuButton({ label, items }: { label: string; items: { label: string; onSelect: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          setOpen((o) => !o);
        }}
        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
      >
        <MoreVertical className="h-5 w-5" aria-hidden />
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-44 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
              className="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ProjectCardView({ card, now }: { card: CardData; now: string }) {
  const menu = useProjectMenu({ id: card.id, title: card.title, archived: card.archived });
  const router = useRouter();
  const items = card.archived
    ? [{ label: "Restore", onSelect: menu.restore }]
    : [
        { label: "Open editor", onSelect: () => router.push(`/projects/${card.id}/editor`) },
        { label: "Rename", onSelect: menu.openRename },
        { label: "Archive", onSelect: menu.openArchive },
      ];
  return (
    <div className="relative flex flex-col rounded-xl border border-zinc-200 bg-white p-3 transition-colors hover:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900">
      <Link href={`/projects/${card.id}`} className="flex flex-1 flex-col gap-2">
        <ProjectThumb slug={card.channel.slug} name={card.channel.name} />
        <h3 className="line-clamp-2 font-medium leading-snug">{card.title}</h3>
        <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{card.channel.name}</p>
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={card.status} />
          <span className="text-xs text-zinc-500 dark:text-zinc-400">{formatAgo(card.updatedAt, new Date(now))}</span>
          {card.notes ? (
            <span data-testid="card-notes" className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              <MessageSquare className="h-3 w-3" aria-hidden />
              {card.notes} open note{card.notes === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{stepLine(card.currentStep)}</p>
      </Link>
      <div className="absolute right-4 top-4 rounded-lg bg-white/90 dark:bg-zinc-900/90">
        <MenuButton label={`Menu for ${card.title}`} items={items} />
      </div>
      {menu.dialogs}
    </div>
  );
}
