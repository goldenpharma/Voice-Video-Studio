"use client";

import { useState, useTransition } from "react";
import { Button, Card, CardHint, CardTitle, cn, inputClass, useToast } from "@/components/ui";
import { saveCompetitorRulesAction } from "@/app/(app)/channels/actions";
import type { CompetitorRules } from "@/lib/youtube-core";

/** Channel page → the owner's competitor picking rules for Research. Editors see them read-only. */
export function CompetitorRulesCard({ slug, initial, canEdit }: { slug: string; initial: CompetitorRules; canEdit: boolean }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const [rules, setRules] = useState(initial);
  const [faces, setFaces] = useState(initial.face_channels.join("\n"));
  const [error, setError] = useState<string | null>(null);

  const save = () =>
    start(async () => {
      const r = await saveCompetitorRulesAction(slug, { ...rules, face_channels: faces.split(/\r?\n/) });
      if (!r.ok) {
        setError(r.error);
        return toast(r.error, "error");
      }
      setError(null);
      toast(r.message ?? "Saved.");
    });

  const box = (key: "faceless_only" | "english_us_only", label: string) => (
    <label className="flex min-h-11 items-center gap-3 text-sm">
      <input type="checkbox" className="h-5 w-5" checked={rules[key]} disabled={!canEdit} onChange={(e) => setRules({ ...rules, [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <Card className="mt-6">
      <CardTitle>Competitor rules for Research</CardTitle>
      <CardHint>Videos that break these are dropped from the picks, with the reason shown.{canEdit ? "" : " Only the owner can change them."}</CardHint>
      <div className="mt-4 flex flex-col gap-3">
        {box("faceless_only", "Faceless channels only (no real person on camera)")}
        <label className="flex flex-wrap items-center gap-3 text-sm">
          <span>Channel no older than</span>
          <input
            type="number"
            min={1}
            max={240}
            className={cn(inputClass, "w-24")}
            value={rules.max_channel_age_months}
            disabled={!canEdit}
            onChange={(e) => setRules({ ...rules, max_channel_age_months: Number(e.target.value) || 1 })}
          />
          <span>months</span>
        </label>
        {box("english_us_only", "English-language channels for a US audience")}
        <label className="text-sm">
          <span className="mb-1 block font-medium">Channels that show a person on camera (one per line)</span>
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">YouTube cannot tell us who shows a face, so list those channels here and they are dropped.</span>
          <textarea className={cn(inputClass, "min-h-24 py-2")} value={faces} disabled={!canEdit} onChange={(e) => setFaces(e.target.value)} />
        </label>
        {error ? <p className="text-sm text-accent">{error}</p> : null}
        {canEdit ? (
          <Button className="self-start" onClick={save} loading={pending}>
            Save competitor rules
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
