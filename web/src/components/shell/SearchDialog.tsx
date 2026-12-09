"use client";

import { useState } from "react";
import { Dialog, EmptyState, inputClass } from "@/components/ui";

/** Finds projects by title. Projects arrive in Phase 2; until then the list is empty. */
export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  return (
    <Dialog open={open} onClose={onClose} title="Search projects">
      <label htmlFor="project-search" className="sr-only">
        Project title
      </label>
      <input
        id="project-search"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Type a video title"
        className={inputClass}
      />
      <EmptyState text={q ? `No videos match “${q}”.` : "No videos yet. Start one from Home."} />
    </Dialog>
  );
}
