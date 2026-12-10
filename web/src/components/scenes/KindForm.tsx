"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Plus, Trash2, Wand2, X } from "lucide-react";
import { Button, cn, inputClass } from "@/components/ui";
import { KIND_FORMS, hookCaptions, linesFromList, listFromLines, snapToWord, type Field, type SideOption, type WordTime } from "@/lib/scenes/forms";

type Spec = Record<string, unknown>;
type Props = { kind: string; spec: Spec; sides: SideOption[]; sceneWords: WordTime[]; readOnly: boolean; onChange: (next: Spec) => void };

const SLOTS = ["A", "B", "C"] as const;

function clean(obj: Spec, k: string, v: unknown): Spec {
  const next = { ...obj };
  if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "number" && !Number.isFinite(v))) delete next[k];
  else next[k] = v;
  return next;
}

/**
 * The per-kind form of a cards or maps scene (Phase 10): sides and sections from the Recordings section, map regions and
 * places from the bundled lists, hook captions filled from the word timings with pop times snapped to a word.
 */
export function KindForm({ kind, spec, sides, sceneWords, readOnly, onChange }: Props) {
  const fields = KIND_FORMS[kind] ?? [];
  return (
    <div className="space-y-3" data-testid="kind-form">
      {fields.map((f) => (
        <FieldBox key={f.key} field={f} value={spec} sides={sides} sceneWords={sceneWords} readOnly={readOnly} onChange={(v) => onChange(clean(spec, f.key, v))} onWhole={onChange} kind={kind} />
      ))}
    </div>
  );
}

function sideOf(sides: SideOption[], slot: unknown): SideOption | undefined {
  return sides.find((s) => s.slot === slot);
}

function FieldBox({ field: f, value, sides, sceneWords, readOnly, onChange, onWhole, kind }: { field: Field; value: Spec; sides: SideOption[]; sceneWords: WordTime[]; readOnly: boolean; onChange: (v: unknown) => void; onWhole?: (s: Spec) => void; kind?: string }) {
  const id = useId();
  const v = value[f.key];
  const label = (
    <label htmlFor={id} className="mb-1 block text-sm font-medium">
      {f.label}
    </label>
  );
  switch (f.type) {
    case "text":
      return (
        <div>
          {label}
          <input id={id} className={inputClass} value={typeof v === "string" ? v : ""} maxLength={f.max} placeholder={f.placeholder} disabled={readOnly} onChange={(e) => onChange(e.target.value)} />
        </div>
      );
    case "long":
      return (
        <div>
          {label}
          <textarea id={id} className={cn(inputClass, "min-h-20 py-2")} value={typeof v === "string" ? v : ""} maxLength={f.max} disabled={readOnly} onChange={(e) => onChange(e.target.value)} />
        </div>
      );
    case "number":
      return (
        <div>
          {label}
          <input
            id={id}
            type="number"
            inputMode="decimal"
            className={cn(inputClass, "tabular-nums")}
            value={typeof v === "number" ? String(v) : ""}
            min={f.min}
            max={f.max}
            step={f.step ?? "any"}
            disabled={readOnly}
            onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
          />
        </div>
      );
    case "select":
      return (
        <div>
          {label}
          <select id={id} className={inputClass} value={typeof v === "string" ? v : ""} disabled={readOnly} onChange={(e) => onChange(e.target.value || undefined)}>
            <option value="">{f.required ? "Choose…" : "Default"}</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      );
    case "bool":
      return (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={v === true} disabled={readOnly} onChange={(e) => onChange(e.target.checked ? true : undefined)} />
          <span>{f.label}</span>
        </label>
      );
    case "side":
      return (
        <div>
          {label}
          <select id={id} className={inputClass} value={typeof v === "string" ? v : ""} disabled={readOnly} onChange={(e) => onChange(e.target.value || undefined)}>
            <option value="">{f.required ? "Choose…" : "None"}</option>
            {SLOTS.filter((s) => s !== "C" || sides.some((x) => x.slot === "C")).map((s) => (
              <option key={s} value={s}>
                {`${s} — ${sideOf(sides, s)?.name ?? `SIDE ${s}`}`}
              </option>
            ))}
          </select>
        </div>
      );
    case "section":
    case "crop": {
      const side = sideOf(sides, value[f.sideKey]);
      const list = side ? (f.type === "section" ? side.sections : side.crops) : [];
      return (
        <div>
          {label}
          <select id={id} className={inputClass} value={typeof v === "string" ? v : ""} disabled={readOnly || !side} onChange={(e) => onChange(e.target.value || undefined)}>
            <option value="">{!side ? "Pick a side first" : list.length ? (f.type === "crop" ? "Whole frame" : "Choose…") : f.type === "crop" ? "No close-ups saved" : "No sections marked yet"}</option>
            {typeof v === "string" && v && !list.includes(v) ? <option value={v}>{`${v} (not marked)`}</option> : null}
            {list.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
          {side && !list.length && f.type === "section" ? <p className="mt-1 text-xs text-zinc-500">Mark sections on the Photos tab → Recordings.</p> : null}
        </div>
      );
    }
    case "seg": {
      const seg = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Spec;
      const sub: Field[] = [
        { key: "side", label: "Side", type: "side", required: true },
        { key: "section", label: "Section", type: "section", sideKey: "side", required: true },
        ...(f.withX ? [{ key: "x", label: "Strip position (0 left – 1 right)", type: "number", min: 0, max: 1, step: 0.05 } as Field] : [{ key: "crop", label: "Close-up", type: "crop", sideKey: "side" } as Field]),
      ];
      return (
        <fieldset className="space-y-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <legend className="px-1 text-sm font-medium">{f.label}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {sub.map((sf) => (
              <FieldBox key={sf.key} field={sf} value={seg} sides={sides} sceneWords={sceneWords} readOnly={readOnly} onChange={(x) => onChange(clean(seg, sf.key, x))} />
            ))}
          </div>
        </fieldset>
      );
    }
    case "lines": {
      const isList = f.key === "items" && kind === "list";
      const text = isList ? linesFromList(value.items, value.marks) : Array.isArray(v) ? (v as unknown[]).map(String).join("\n") : "";
      return (
        <LinesBox
          id={id}
          label={label}
          initial={text}
          readOnly={readOnly}
          onText={(t) => {
            if (isList && onWhole) {
              const { items, marks } = listFromLines(t);
              onWhole(clean(clean(value, "items", items), "marks", marks.some((m) => m !== "none") ? marks : undefined));
            } else
              onChange(
                t
                  .split("\n")
                  .map((x) => x.trim().slice(0, f.itemMax))
                  .filter(Boolean)
                  .slice(0, f.max),
              );
          }}
        />
      );
    }
    case "rows":
      return <Rows field={f} rows={Array.isArray(v) ? (v as Spec[]) : []} sides={sides} sceneWords={sceneWords} readOnly={readOnly} onChange={onChange} />;
    case "regions":
      return <RegionPicker value={Array.isArray(v) ? (v as string[]) : []} readOnly={readOnly} onChange={onChange} />;
    case "stops":
      return <StopsEditor value={Array.isArray(v) ? (v as Spec[]) : []} readOnly={readOnly} onChange={onChange} />;
  }
}

function LinesBox({ id, label, initial, readOnly, onText }: { id: string; label: React.ReactNode; initial: string; readOnly: boolean; onText: (t: string) => void }) {
  const [text, setText] = useState(initial);
  return (
    <div>
      {label}
      <textarea
        id={id}
        className={cn(inputClass, "min-h-24 py-2")}
        value={text}
        disabled={readOnly}
        onChange={(e) => {
          setText(e.target.value);
          onText(e.target.value);
        }}
      />
    </div>
  );
}

function Rows({ field: f, rows, sides, sceneWords, readOnly, onChange }: { field: Extract<Field, { type: "rows" }>; rows: Spec[]; sides: SideOption[]; sceneWords: WordTime[]; readOnly: boolean; onChange: (v: unknown) => void }) {
  const set = (i: number, row: Spec) => onChange(rows.map((r, k) => (k === i ? row : r)));
  const blank = (): Spec => {
    const r: Spec = {};
    for (const sf of f.fields) if (sf.type === "select" && sf.required) r[sf.key] = sf.options[0]!.value;
    if (f.timed) r.at = rows.length ? Number(rows[rows.length - 1]!.at ?? 0) : 0;
    return r;
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{f.label}</legend>
      {f.key === "captions" && !readOnly ? (
        <Button variant="ghost" disabled={!sceneWords.length} onClick={() => onChange(hookCaptions(sceneWords))}>
          <Wand2 className="h-4 w-4" aria-hidden /> Fill captions from the spoken words
        </Button>
      ) : null}
      {rows.map((r, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <div className="grid gap-2 sm:grid-cols-2">
            {f.fields.map((sf) => (
              <FieldBox key={sf.key} field={sf} value={r} sides={sides} sceneWords={sceneWords} readOnly={readOnly} onChange={(x) => set(i, clean(r, sf.key, x))} />
            ))}
          </div>
          {!readOnly ? (
            <div className="flex flex-wrap gap-2">
              {f.timed && sceneWords.length ? (
                <Button variant="ghost" onClick={() => set(i, { ...r, at: snapToWord(Number(r.at ?? 0), sceneWords) })}>
                  Snap to the nearest word
                </Button>
              ) : null}
              <Button variant="ghost" aria-label={`Remove ${f.label} ${i + 1}`} onClick={() => onChange(rows.filter((_, k) => k !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden /> Remove
              </Button>
            </div>
          ) : null}
        </div>
      ))}
      {!readOnly && rows.length < f.max ? (
        <Button variant="secondary" onClick={() => onChange([...rows, blank()])}>
          <Plus className="h-4 w-4" aria-hidden /> {f.addLabel}
        </Button>
      ) : null}
    </fieldset>
  );
}

type Region = { name: string; kind: string; continent: string };
type Place = [string, string, number, number];

function useJson<T>(load: () => Promise<{ default: unknown }>): T[] {
  const [rows, setRows] = useState<T[]>([]);
  useEffect(() => {
    let live = true;
    load()
      .then((m) => live && setRows(m.default as T[]))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return rows;
}

function RegionPicker({ value, readOnly, onChange }: { value: string[]; readOnly: boolean; onChange: (v: unknown) => void }) {
  const all = useJson<Region>(() => import("@/lib/shared/maps-regions.json"));
  const [q, setQ] = useState("");
  const id = useId();
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return all.filter((r) => r.name.toLowerCase().includes(t) && !value.includes(r.name)).slice(0, 8);
  }, [all, q, value]);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        Countries and regions
      </label>
      <div className="mb-2 flex flex-wrap gap-2">
        {value.map((r) => (
          <span key={r} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-accent/10 px-3 text-sm">
            {r}
            {!readOnly ? (
              <button type="button" aria-label={`Remove ${r}`} className="min-h-11 min-w-11" onClick={() => onChange(value.filter((x) => x !== r))}>
                <X className="mx-auto h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </span>
        ))}
        {!value.length ? <span className="text-sm text-zinc-500">None picked yet.</span> : null}
      </div>
      {!readOnly ? (
        <>
          <input id={id} className={inputClass} value={q} placeholder="Type a country or region, e.g. Kazakhstan" onChange={(e) => setQ(e.target.value)} />
          {hits.length ? (
            <ul className="mt-1 max-h-60 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800" role="listbox" aria-label="Matching regions">
              {hits.map((r) => (
                <li key={r.name}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    onClick={() => {
                      onChange([...value, r.name].slice(0, 12));
                      setQ("");
                    }}
                  >
                    <span className="truncate">{r.name}</span>
                    <span className="shrink-0 text-xs text-zinc-500">{r.kind === "country" ? r.continent : "State / province"}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function StopsEditor({ value, readOnly, onChange }: { value: Spec[]; readOnly: boolean; onChange: (v: unknown) => void }) {
  const all = useJson<Place>(() => import("@/lib/shared/maps-places.json"));
  const [q, setQ] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const id = useId();
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return all.filter((p) => p[0].toLowerCase().startsWith(t)).slice(0, 8);
  }, [all, q]);
  const add = (s: Spec) => {
    onChange([...value, s].slice(0, 12));
    setQ("");
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Stops in order (route drawn in red)</legend>
      <ol className="space-y-2">
        {value.map((s, i) => (
          <li key={i} className="grid items-end gap-2 rounded-lg border border-zinc-200 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] dark:border-zinc-800">
            <span className="min-h-11 content-center text-sm">
              {i + 1}. {String(s.place ?? (typeof s.lat === "number" ? `${s.lat}, ${s.lon}` : ""))}
            </span>
            <input
              className={inputClass}
              aria-label={`Label for stop ${i + 1}`}
              value={String(s.label ?? "")}
              maxLength={60}
              placeholder="Label (optional)"
              disabled={readOnly}
              onChange={(e) => onChange(value.map((x, k) => (k === i ? clean(x, "label", e.target.value) : x)))}
            />
            {!readOnly ? (
              <Button variant="ghost" aria-label={`Remove stop ${i + 1}`} onClick={() => onChange(value.filter((_, k) => k !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      {!readOnly && value.length < 12 ? (
        <div className="space-y-2">
          <label htmlFor={id} className="block text-sm">
            Add a city (about 7,000 to pick from)
          </label>
          <input id={id} className={inputClass} value={q} placeholder="e.g. Samarqand" onChange={(e) => setQ(e.target.value)} />
          {hits.length ? (
            <ul className="max-h-60 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800" role="listbox" aria-label="Matching places">
              {hits.map((p) => (
                <li key={`${p[0]}-${p[1]}-${p[2]}`}>
                  <button type="button" role="option" aria-selected={false} className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800" onClick={() => add({ place: `${p[0]}, ${p[1]}` })}>
                    <span className="truncate">{p[0]}</span>
                    <span className="shrink-0 text-xs text-zinc-500">{p[1]}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input className={inputClass} aria-label="Latitude" inputMode="decimal" placeholder="Latitude, e.g. 39.65" value={lat} onChange={(e) => setLat(e.target.value)} />
            <input className={inputClass} aria-label="Longitude" inputMode="decimal" placeholder="Longitude, e.g. 66.96" value={lon} onChange={(e) => setLon(e.target.value)} />
            <Button
              variant="secondary"
              disabled={!(Math.abs(Number(lat)) <= 90 && Math.abs(Number(lon)) <= 180 && lat.trim() !== "" && lon.trim() !== "")}
              onClick={() => {
                add({ lat: Number(lat), lon: Number(lon) });
                setLat("");
                setLon("");
              }}
            >
              Add this point
            </Button>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}
