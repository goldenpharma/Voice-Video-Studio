"use client";

import { useEffect, useState } from "react";
import type { PackView } from "@/lib/upload-pack";
import { PACK_SECTIONS, type SectionId } from "@/lib/upload/pack-core";
import { SLOTS, type Slot } from "@/lib/upload/titles";
import { Section } from "./pack-ui";
import { ThumbnailsSection } from "./ThumbnailsSection";
import { TitlesSection } from "./TitlesSection";
import { DescriptionSection } from "./DescriptionSection";
import { PinnedSection, SettingsSection, TagsSection, TranscriptSection } from "./MoreSections";
import type { BitsRun } from "./BitsProgress";

type Props = { data: PackView; isOwner: boolean; readOnly: boolean; fileStem: string };

const titlesOf = (data: PackView) => Object.fromEntries(SLOTS.map((s) => [s, data.titles.find((t) => t.slot === s)?.title ?? ""])) as Record<Slot, string>;

/** Project → Upload tab → Upload pack (Phase 15): steps 8, 9 and 10 in one place. */
export function UploadPack({ data, isOwner, readOnly, fileStem }: Props) {
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => Object.fromEntries(PACK_SECTIONS.map((p) => [p.id, true])) as Record<SectionId, boolean>);
  const [titles, setTitles] = useState<Record<Slot, string>>(() => titlesOf(data));
  const [bits, setBits] = useState<BitsRun | null>(data.bitsJob ? { jobId: data.bitsJob.id, want: null } : null);

  // Saved titles (a Claude run, or another member) replace what is in the boxes.
  const savedTitles = JSON.stringify(data.titles);
  useEffect(() => setTitles(titlesOf(data)), [savedTitles]); // eslint-disable-line react-hooks/exhaustive-deps

  // Phones: an accordion with the first unfinished section open.
  useEffect(() => {
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    const first = PACK_SECTIONS.find((p) => !data.sections[p.id].done)?.id ?? "thumbnails";
    setOpen(Object.fromEntries(PACK_SECTIONS.map((p) => [p.id, p.id === first])) as Record<SectionId, boolean>);
    // Only on the first render of this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (id: SectionId) => setOpen((o) => ({ ...o, [id]: !o[id] }));
  const sec = (id: SectionId) => {
    const p = PACK_SECTIONS.find((x) => x.id === id)!;
    return { id, title: p.label, step: p.step, done: data.sections[id].done, open: open[id], onToggle: () => toggle(id) };
  };

  return (
    <div className="space-y-4" data-testid="upload-pack">
      <Section {...sec("thumbnails")}>
        <ThumbnailsSection data={data} titles={titles} readOnly={readOnly} isOwner={isOwner} />
      </Section>
      <Section {...sec("titles")}>
        <TitlesSection data={data} titles={titles} setTitles={setTitles} isOwner={isOwner} readOnly={readOnly} />
      </Section>
      <Section {...sec("description")}>
        <DescriptionSection data={data} isOwner={isOwner} readOnly={readOnly} bits={bits} setBits={setBits} />
      </Section>
      <Section {...sec("tags")}>
        <TagsSection data={data} isOwner={isOwner} readOnly={readOnly} bits={bits} setBits={setBits} />
      </Section>
      <Section {...sec("pinned")}>
        <PinnedSection data={data} isOwner={isOwner} readOnly={readOnly} bits={bits} setBits={setBits} />
      </Section>
      <Section {...sec("transcript")}>
        <TranscriptSection data={data} fileStem={fileStem} />
      </Section>
      <Section {...sec("settings")}>
        <SettingsSection data={data} isOwner={isOwner} readOnly={readOnly} />
      </Section>
    </div>
  );
}
