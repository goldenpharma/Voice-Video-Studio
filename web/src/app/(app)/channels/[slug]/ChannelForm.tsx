"use client";

import { useEffect, useId, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Lock, Plus, Trash2 } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Dialog, TextField, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import {
  ALTERED_LABELS,
  CATEGORY_LABELS,
  LANGUAGE_LABELS,
  LOOK_LABELS,
  LOOKS,
  type ChannelForm as FormValues,
  type Competitor,
} from "@/lib/channels-core";
import { formatDuration } from "@/lib/format";
import { parseDuration } from "@/lib/duration-input";
import { resetChannelAction, saveChannelAction } from "../actions";

type DurationKey = "min_length_seconds" | "target_min_seconds" | "target_max_seconds";
const DURATIONS: DurationKey[] = ["min_length_seconds", "target_min_seconds", "target_max_seconds"];

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      <CardHint>{hint}</CardHint>
      <div className="mt-4 grid gap-4 md:grid-cols-2">{children}</div>
    </Card>
  );
}

function TextArea({
  label,
  value,
  onChange,
  disabled,
  rows = 4,
  hint,
  wide = true,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  rows?: number;
  hint?: string;
  wide?: boolean;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className={wide ? "md:col-span-2" : undefined}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(inputClass, "py-2 leading-relaxed")}
      />
      {hint && !error ? <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{hint}</p> : null}
      {error ? <p className="mt-1 text-sm text-accent">{error}</p> : null}
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  disabled,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function Toggle({ label, checked, onChange, disabled, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled: boolean; hint?: string }) {
  const id = useId();
  return (
    // The whole row is the label, at least 44 px tall, so the tap target is big enough on a phone.
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-sm">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-5 w-5 shrink-0 accent-indigo-600"
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint ? <span className="block text-xs text-zinc-500 dark:text-zinc-400">{hint}</span> : null}
      </span>
    </label>
  );
}

const lines = (v: string[]) => v.join("\n");
const toList = (v: string) =>
  v
    .split(/\n|,(?=\s)/)
    .map((s) => s.trim())
    .filter(Boolean);

export type VoiceChoice = { id: string; name: string; language: "en-US" | "ta"; line: string };

export function ChannelForm({ slug, initial, canEdit, voices = [] }: { slug: string; initial: FormValues; canEdit: boolean; voices?: VoiceChoice[] }) {
  const router = useRouter();
  const toast = useToast();
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(initial);
  const [durations, setDurations] = useState<Record<DurationKey, string>>(
    () => Object.fromEntries(DURATIONS.map((k) => [k, formatDuration(initial[k])])) as Record<DurationKey, string>,
  );
  const [lists, setLists] = useState({
    title_must_include: lines(initial.title_must_include),
    brand_terms: lines(initial.brand_terms),
    default_tags: lines(initial.default_tags),
  });
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, start] = useTransition();
  const disabled = !canEdit || pending;

  useEffect(() => {
    setSaved(initial);
    setValues(initial);
    setDurations(Object.fromEntries(DURATIONS.map((k) => [k, formatDuration(initial[k])])) as Record<DurationKey, string>);
    setLists({
      title_must_include: lines(initial.title_must_include),
      brand_terms: lines(initial.brand_terms),
      default_tags: lines(initial.default_tags),
    });
  }, [initial]);

  const current = useMemo<FormValues>(() => {
    const out: FormValues = {
      ...values,
      title_must_include: toList(lists.title_must_include),
      brand_terms: toList(lists.brand_terms),
      default_tags: toList(lists.default_tags),
    };
    for (const k of DURATIONS) out[k] = parseDuration(durations[k]) ?? -1;
    return out;
  }, [values, lists, durations]);
  const dirty = canEdit && JSON.stringify(current) !== JSON.stringify(saved);

  // Unsaved changes warning on leaving (tab close / reload, and links inside the app).
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]");
      if (!a || (a as HTMLAnchorElement).target === "_blank") return;
      if (!window.confirm("You have unsaved changes. Leave without saving?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  const set = <K extends keyof FormValues>(k: K, v: FormValues[K]) => setValues((s) => ({ ...s, [k]: v }));
  const fieldError = (f: string) => (error?.field === f ? error.text : null);

  const save = () =>
    start(async () => {
      setError(null);
      for (const k of DURATIONS) {
        if (parseDuration(durations[k]) === null) {
          setError({ field: k, text: "Type a length like 8:00." });
          return;
        }
      }
      const r = await saveChannelAction(slug, current);
      if (r.ok) {
        setSaved(current);
        toast("Channel rules saved.");
        router.refresh();
      } else {
        setError({ field: r.field, text: r.error });
        toast(r.error, "error");
      }
    });

  const reset = () =>
    start(async () => {
      const r = await resetChannelAction(slug);
      setConfirmReset(false);
      if (r.ok) {
        toast("Starting rules are back.");
        router.refresh();
      } else toast(r.error, "error");
    });

  const competitors = values.competitors;
  const setCompetitor = (i: number, patch: Partial<Competitor>) =>
    set(
      "competitors",
      competitors.map((c, j) => (j === i ? { ...c, ...patch } : c)),
    );

  return (
    <form
      className="space-y-4 pb-24"
      onSubmit={(e) => {
        e.preventDefault();
        if (canEdit) save();
      }}
    >
      {!canEdit ? (
        <Card className="flex items-center gap-3">
          <Lock className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden />
          <p className="text-sm">Only the owner can change channel rules.</p>
        </Card>
      ) : null}

      <Section title="Basics" hint="Who this channel is on YouTube.">
        <TextField label="Channel name" value={values.name} disabled={disabled} onChange={(e) => set("name", e.target.value)} error={fieldError("name")} />
        <TextField label="Handle" value={values.handle} disabled={disabled} onChange={(e) => set("handle", e.target.value)} placeholder="@yourchannel" />
        <TextField
          label="YouTube channel ID"
          value={values.youtube_channel_id ?? ""}
          disabled={disabled}
          onChange={(e) => set("youtube_channel_id", e.target.value)}
          error={fieldError("youtube_channel_id")}
          hint="Starts with UC. Leave empty if you do not know it yet."
        />
        <Select
          label="Language"
          value={values.language}
          disabled={disabled}
          onChange={(v) => set("language", v as FormValues["language"])}
          options={Object.entries(LANGUAGE_LABELS).map(([value, label]) => ({ value, label }))}
        />
      </Section>

      <Section title="Script rules" hint="How scripts and titles for this channel are written.">
        <TextArea label="Script rules" rows={8} value={values.script_rules} disabled={disabled} onChange={(v) => set("script_rules", v)} />
        <TextField label="Title pattern" value={values.title_pattern} disabled={disabled} onChange={(e) => set("title_pattern", e.target.value)} />
        <TextField
          label="Title length limit"
          type="number"
          inputMode="numeric"
          value={String(values.title_max_chars)}
          disabled={disabled}
          onChange={(e) => set("title_max_chars", Number(e.target.value))}
          error={fieldError("title_max_chars")}
          hint="Characters. YouTube allows 100."
        />
        <TextArea
          label="Words the title must include"
          rows={3}
          wide={false}
          value={lists.title_must_include}
          disabled={disabled}
          onChange={(v) => setLists((s) => ({ ...s, title_must_include: v }))}
          hint="One per line. Optional."
        />
        <TextArea label="Chapter rules" rows={3} wide={false} value={values.chapter_rules} disabled={disabled} onChange={(v) => set("chapter_rules", v)} />
        <TextField
          label="Minimum length"
          value={durations.min_length_seconds}
          disabled={disabled}
          onChange={(e) => setDurations((s) => ({ ...s, min_length_seconds: e.target.value }))}
          error={fieldError("min_length_seconds")}
          hint="Minutes:seconds, like 8:00."
        />
        <TextField
          label="Reading speed (words a minute)"
          type="number"
          inputMode="numeric"
          value={String(values.words_per_minute)}
          disabled={disabled}
          onChange={(e) => set("words_per_minute", Number(e.target.value))}
          error={fieldError("words_per_minute")}
          hint="Used to guess a script's length. Caspian reads about 179."
        />
        <TextField
          label="Target length — shortest"
          value={durations.target_min_seconds}
          disabled={disabled}
          onChange={(e) => setDurations((s) => ({ ...s, target_min_seconds: e.target.value }))}
          error={fieldError("target_min_seconds")}
        />
        <TextField
          label="Target length — longest"
          value={durations.target_max_seconds}
          disabled={disabled}
          onChange={(e) => setDurations((s) => ({ ...s, target_max_seconds: e.target.value }))}
          error={fieldError("target_max_seconds")}
        />
        <TextField
          label="Minimum words"
          type="number"
          inputMode="numeric"
          value={values.min_words === null ? "" : String(values.min_words)}
          disabled={disabled}
          onChange={(e) => set("min_words", e.target.value === "" ? null : Number(e.target.value))}
          hint="Optional."
        />
        <TextArea
          label="Brand spellings"
          rows={4}
          wide={false}
          value={lists.brand_terms}
          disabled={disabled}
          onChange={(v) => setLists((s) => ({ ...s, brand_terms: v }))}
          hint="Words that must be spelled exactly, one per line (e.g. iDEN, Amp'd)."
        />
      </Section>

      <Section title="Voice" hint="The voice Voice Studio picks first for this channel's videos.">
        <Select
          label="Default voice"
          value={values.default_voice_id ?? ""}
          disabled={disabled}
          onChange={(v) => set("default_voice_id", v || null)}
          options={[
            { value: "", label: "No default voice" },
            ...voices
              .filter((v) => v.language === values.language || v.id === values.default_voice_id)
              .map((v) => ({ value: v.id, label: `${v.name} — ${v.line}` })),
          ]}
        />
        <TextField
          label="Voice note"
          hint="Optional, e.g. the voice used in another tool."
          value={values.default_voice_note}
          disabled={disabled}
          onChange={(e) => set("default_voice_note", e.target.value)}
        />
        <Toggle
          label="Usually uploaded from another tool"
          hint="The voiceover is normally made elsewhere and uploaded."
          checked={values.voice_usually_uploaded}
          disabled={disabled}
          onChange={(v) => set("voice_usually_uploaded", v)}
        />
      </Section>

      <Section title="Look" hint="How new videos for this channel look by default. Caption style arrives later.">
        <Select
          label="Default look"
          value={values.default_look}
          disabled={disabled}
          onChange={(v) => set("default_look", v as FormValues["default_look"])}
          options={LOOKS.map((l) => ({ value: l, label: LOOK_LABELS[l] }))}
        />
      </Section>

      <Section title="Upload defaults" hint="Filled in for every upload on this channel.">
        <Select
          label="Video language"
          value={values.language}
          disabled={disabled}
          onChange={(v) => set("language", v as FormValues["language"])}
          options={Object.entries(LANGUAGE_LABELS).map(([value, label]) => ({ value, label }))}
        />
        <Select
          label="Made for kids"
          value={values.made_for_kids ? "yes" : "no"}
          disabled={disabled}
          onChange={(v) => set("made_for_kids", v === "yes")}
          options={[
            { value: "no", label: "No" },
            { value: "yes", label: "Yes" },
          ]}
        />
        <Select
          label="Altered or synthetic content"
          value={values.altered_content}
          disabled={disabled}
          onChange={(v) => set("altered_content", v as FormValues["altered_content"])}
          options={Object.entries(ALTERED_LABELS).map(([value, label]) => ({ value, label }))}
        />
        <Select
          label="Category"
          value={String(values.category_id)}
          disabled={disabled}
          onChange={(v) => set("category_id", Number(v))}
          options={Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label }))}
        />
        <TextField
          label="Default schedule time (IST)"
          type="time"
          value={values.schedule_time_ist}
          disabled={disabled}
          onChange={(e) => set("schedule_time_ist", e.target.value)}
          error={fieldError("schedule_time_ist")}
          hint="12:00 AM IST unless you change it."
        />
        <TextArea
          label="Tags that always go in"
          rows={3}
          wide={false}
          value={lists.default_tags}
          disabled={disabled}
          onChange={(v) => setLists((s) => ({ ...s, default_tags: v }))}
          hint="One per line."
        />
        <TextArea
          label="Description footer lines"
          rows={4}
          value={values.description_footer}
          disabled={disabled}
          onChange={(v) => set("description_footer", v)}
        />
      </Section>

      <Card>
        <CardTitle>Competitors</CardTitle>
        <CardHint>Channels to learn structure from — never their sentences.</CardHint>
        <div className="mt-4 space-y-3">
          {competitors.length === 0 ? <p className="text-sm text-zinc-500 dark:text-zinc-400">No competitors added yet.</p> : null}
          {competitors.map((c, i) => (
            <div key={i} className="grid gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800 md:grid-cols-[1fr_1fr_2fr_auto]">
              <TextField label="Name" value={c.name} disabled={disabled} onChange={(e) => setCompetitor(i, { name: e.target.value })} />
              <TextField label="Handle" value={c.handle} disabled={disabled} onChange={(e) => setCompetitor(i, { handle: e.target.value })} />
              <TextField label="Note" value={c.note} disabled={disabled} onChange={(e) => setCompetitor(i, { note: e.target.value })} />
              {canEdit ? (
                <Button
                  variant="ghost"
                  className="self-end"
                  aria-label={`Remove ${c.name || "competitor"}`}
                  disabled={disabled}
                  onClick={() => set("competitors", competitors.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              ) : null}
            </div>
          ))}
          {canEdit ? (
            <Button variant="secondary" disabled={disabled} onClick={() => set("competitors", [...competitors, { name: "", handle: "", note: "" }])}>
              <Plus className="h-4 w-4" aria-hidden /> Add competitor
            </Button>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardTitle>Notes</CardTitle>
        <CardHint>Lessons for this channel. Wrap up adds to these later.</CardHint>
        <div className="mt-4 grid">
          <TextArea label="Notes" rows={5} value={values.notes} disabled={disabled} onChange={(v) => set("notes", v)} />
        </div>
      </Card>

      {canEdit ? (
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-zinc-200 bg-zinc-50/95 px-4 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 md:mx-0 md:rounded-xl md:border">
          {error && !error.field ? <p className="mr-auto text-sm text-accent">{error.text}</p> : null}
          {dirty ? <p className="mr-auto text-sm text-amber-600 dark:text-amber-400">You have unsaved changes.</p> : null}
          <Button variant="danger" disabled={pending} onClick={() => setConfirmReset(true)}>
            Reset to starting rules
          </Button>
          <Button type="submit" loading={pending}>
            Save changes
          </Button>
        </div>
      ) : null}

      <Dialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset to starting rules?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmReset(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={pending} onClick={reset}>
              Reset
            </Button>
          </>
        }
      >
        <p className="text-sm">Every field on this page goes back to the rules the studio started with. Your changes and notes here are replaced.</p>
      </Dialog>
    </form>
  );
}
