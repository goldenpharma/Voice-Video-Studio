"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { PackView } from "@/lib/upload-pack";
import {
  PACK_SECTIONS,
  canContinue,
  sectionsDoneCount,
  type SectionId,
} from "@/lib/upload/pack-core";
import { SLOTS, type Slot } from "@/lib/upload/titles";
import { DoneMark, Section } from "./pack-ui";
import { ThumbnailsSection } from "./ThumbnailsSection";
import { TitlesSection } from "./TitlesSection";
import { DescriptionSection } from "./DescriptionSection";
import {
  PinnedSection,
  SettingsSection,
  TagsSection,
  TranscriptSection,
} from "./MoreSections";
import type { BitsRun } from "./BitsProgress";

type Props = {
  data: PackView;
  isOwner: boolean;
  readOnly: boolean;
  fileStem: string;
};

const titlesOf = (data: PackView) =>
  Object.fromEntries(
    SLOTS.map((s) => [s, data.titles.find((t) => t.slot === s)?.title ?? ""]),
  ) as Record<Slot, string>;

/** Project → Upload tab → Upload pack (Phase 15): steps 8, 9 and 10 in one place. */
export function UploadPack({ data, isOwner, readOnly, fileStem }: Props) {
  const [open, setOpen] = useState<Record<SectionId, boolean>>(
    () =>
      Object.fromEntries(PACK_SECTIONS.map((p) => [p.id, true])) as Record<
        SectionId,
        boolean
      >,
  );
  const [titles, setTitles] = useState<Record<Slot, string>>(() =>
    titlesOf(data),
  );
  const [bits, setBits] = useState<BitsRun | null>(
    data.bitsJob ? { jobId: data.bitsJob.id, want: null } : null,
  );

  // Saved titles (a Claude run, or another member) replace what is in the boxes.
  const savedTitles = JSON.stringify(data.titles);
  useEffect(() => setTitles(titlesOf(data)), [savedTitles]); // eslint-disable-line react-hooks/exhaustive-deps

  // Phones: an accordion with the first unfinished section open.
  useEffect(() => {
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    const first =
      PACK_SECTIONS.find((p) => !data.sections[p.id].done)?.id ?? "thumbnails";
    setOpen(
      Object.fromEntries(
        PACK_SECTIONS.map((p) => [p.id, p.id === first]),
      ) as Record<SectionId, boolean>,
    );
    // Only on the first render of this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (id: SectionId) => setOpen((o) => ({ ...o, [id]: !o[id] }));
  const sec = (id: SectionId) => {
    const p = PACK_SECTIONS.find((x) => x.id === id)!;
    return {
      id,
      title: p.label,
      step: p.step,
      done: data.sections[id].done,
      open: open[id],
      onToggle: () => toggle(id),
    };
  };

  const doneCount = sectionsDoneCount(data.sections);
  const ready = canContinue(data.steps);
  const jump = (id: SectionId) => {
    setOpen((o) => ({ ...o, [id]: true }));
    document
      .getElementById(`pack-${id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div
      className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-6"
      data-testid="upload-pack"
    >
      {/* Desktop: sticky side list with a tick or a red dot per section. */}
      <nav aria-label="Upload pack sections" className="hidden lg:block">
        <ul
          className="sticky top-4 space-y-1 rounded-xl border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900"
          data-testid="pack-side-list"
        >
          {PACK_SECTIONS.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                onClick={() => jump(p.id)}
                data-testid={`pack-side-${p.id}`}
                data-done={data.sections[p.id].done ? "yes" : "no"}
              >
                <DoneMark done={data.sections[p.id].done} />
                <span className="min-w-0 truncate">{p.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 space-y-4">
        {!data.videoBuilt ? (
          <p
            className="rounded-xl border border-zinc-200 bg-zinc-100 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400"
            data-testid="pack-not-built"
          >
            The video is not built yet. You can still fill in the pack.
          </p>
        ) : null}
        <Section {...sec("thumbnails")}>
          <ThumbnailsSection
            data={data}
            titles={titles}
            readOnly={readOnly}
            isOwner={isOwner}
          />
        </Section>
        <Section {...sec("titles")}>
          <TitlesSection
            data={data}
            titles={titles}
            setTitles={setTitles}
            isOwner={isOwner}
            readOnly={readOnly}
          />
        </Section>
        <Section {...sec("description")}>
          <DescriptionSection
            data={data}
            isOwner={isOwner}
            readOnly={readOnly}
            bits={bits}
            setBits={setBits}
          />
        </Section>
        <Section {...sec("tags")}>
          <TagsSection
            data={data}
            isOwner={isOwner}
            readOnly={readOnly}
            bits={bits}
            setBits={setBits}
          />
        </Section>
        <Section {...sec("pinned")}>
          <PinnedSection
            data={data}
            isOwner={isOwner}
            readOnly={readOnly}
            bits={bits}
            setBits={setBits}
          />
        </Section>
        <Section {...sec("transcript")}>
          <TranscriptSection data={data} fileStem={fileStem} />
        </Section>
        <Section {...sec("settings")}>
          <SettingsSection data={data} isOwner={isOwner} readOnly={readOnly} />
        </Section>

        {/* Bottom bar: how much of the pack is complete, and the way on to scheduling (Phase 16). */}
        <div
          className="sticky bottom-0 z-10 flex flex-col gap-2 rounded-xl border border-zinc-200 bg-white/95 p-3 backdrop-blur sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900/95"
          data-testid="pack-bar"
        >
          <p className="text-sm font-medium" data-testid="pack-count">
            Pack: {doneCount} of {PACK_SECTIONS.length} sections complete
          </p>
          {ready ? (
            <Link
              href={`/projects/${data.projectId}?tab=overview#step-11`}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500 sm:w-auto"
              data-testid="pack-continue"
            >
              Continue to scheduling{" "}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          ) : (
            <span className="flex flex-col gap-1 sm:items-end">
              <button
                type="button"
                disabled
                className={cn(
                  "inline-flex min-h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg bg-indigo-600/50 px-4 text-sm font-medium text-white sm:w-auto",
                )}
                data-testid="pack-continue"
              >
                Continue to scheduling{" "}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Finish steps 7–10 first.
              </span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
