"use client";

import { useEffect, useState } from "react";
import type { PackView } from "@/lib/upload-pack";
import { PACK_SECTIONS, type SectionId } from "@/lib/upload/pack-core";
import { SLOTS, type Slot } from "@/lib/upload/titles";
import { Section } from "./pack-ui";
import { ThumbnailsSection } from "./ThumbnailsSection";

type Props = { data: PackView; isOwner: boolean; readOnly: boolean; fileStem: string };

/** Project → Upload tab → Upload pack (Phase 15): steps 8, 9 and 10 in one place. */
export function UploadPack({ data, isOwner, readOnly }: Props) {
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => Object.fromEntries(PACK_SECTIONS.map((p) => [p.id, true])) as Record<SectionId, boolean>);
  const [titles] = useState<Record<Slot, string>>(() => Object.fromEntries(SLOTS.map((s) => [s, data.titles.find((t) => t.slot === s)?.title ?? ""])) as Record<Slot, string>);

  // Phones: an accordion with the first unfinished section open.
  useEffect(() => {
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    const first = PACK_SECTIONS.find((p) => !data.sections[p.id].done)?.id ?? "thumbnails";
    setOpen(Object.fromEntries(PACK_SECTIONS.map((p) => [p.id, p.id === first])) as Record<SectionId, boolean>);
    // Only on the first render of this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (id: SectionId) => setOpen((o) => ({ ...o, [id]: !o[id] }));
  const meta = (id: SectionId) => PACK_SECTIONS.find((p) => p.id === id)!;

  return (
    <div className="space-y-4" data-testid="upload-pack">
      <Section id="thumbnails" title="Thumbnails" step={meta("thumbnails").step} done={data.sections.thumbnails.done} open={open.thumbnails} onToggle={() => toggle("thumbnails")}>
        <ThumbnailsSection data={data} titles={titles} readOnly={readOnly} isOwner={isOwner} />
      </Section>
    </div>
  );
}
