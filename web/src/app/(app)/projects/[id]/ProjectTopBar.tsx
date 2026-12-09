"use client";

import Link from "next/link";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArrowLeft, Pencil } from "lucide-react";
import { Button, Card, useToast } from "@/components/ui";
import { ChannelChip } from "@/components/channels/ChannelBadge";
import { MenuButton, useProjectMenu } from "@/components/projects/ProjectCardView";
import { StatusPill } from "@/components/projects/StatusPill";
import type { ProjectStatus } from "@/lib/steps-core";
import { duplicateProjectAction } from "../actions";

export function ProjectTopBar({
  project,
  channel,
  status,
  publishText,
}: {
  project: { id: string; title: string; archived: boolean };
  channel: { slug: string; name: string };
  status: ProjectStatus;
  publishText: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const menu = useProjectMenu(project);
  const [pending, start] = useTransition();

  const duplicate = () =>
    start(async () => {
      const r = await duplicateProjectAction(project.id);
      if (r.ok && r.data) {
        toast("Copy made.");
        router.push(`/projects/${r.data.id}`);
      } else if (!r.ok) toast(r.error, "error");
    });

  const items = [
    ...(project.archived ? [{ label: "Restore", onSelect: menu.restore }] : [{ label: "Archive", onSelect: menu.openArchive }]),
    { label: "Duplicate as new", onSelect: duplicate },
  ];

  return (
    <div className="mb-4 space-y-3">
      {project.archived ? (
        <Card className="flex flex-col gap-3 border-amber-500/60 sm:flex-row sm:items-center">
          <Archive className="h-5 w-5 shrink-0 text-amber-500" aria-hidden />
          <p className="flex-1 text-sm">
            <span className="font-medium">Archived.</span> This video is hidden from Home. Restore it to keep working on it.
          </p>
          <Button variant="secondary" onClick={menu.restore} loading={menu.pending}>
            Restore
          </Button>
        </Card>
      ) : null}
      <div className="flex items-start gap-2">
        <Link
          href="/"
          aria-label="Back to Home"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={menu.openRename}
            title="Rename"
            className="group flex min-h-11 max-w-full items-center gap-2 text-left"
            aria-label={`Rename ${project.title}`}
          >
            <h1 className="break-words font-heading text-2xl leading-tight sm:text-3xl">{project.title}</h1>
            <Pencil className="h-4 w-4 shrink-0 text-zinc-400 opacity-60 group-hover:opacity-100" aria-hidden />
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
            <ChannelChip slug={channel.slug} name={channel.name} />
            <StatusPill status={status} />
            <span>{publishText}</span>
          </div>
        </div>
        <MenuButton label="Video menu" items={items} />
      </div>
      {pending ? <p className="text-sm text-zinc-500">Making a copy…</p> : null}
      {menu.dialogs}
    </div>
  );
}
