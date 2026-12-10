/**
 * Scene forms for the cards and maps looks (Phase 10): which fields each kind shows, and small pure helpers
 * (hook captions from the word timings, pop times snapped to a word, the title-length warning). Safe for the browser.
 */

export type WordTime = [string, number, number]; // word, start, end (seconds, whole voiceover)

export type SideOption = { slot: "A" | "B" | "C"; name: string; sections: string[]; crops: string[] };

export type Field =
  | { key: string; label: string; type: "text"; max: number; placeholder?: string; required?: boolean }
  | { key: string; label: string; type: "long"; max: number; placeholder?: string; required?: boolean }
  | { key: string; label: string; type: "number"; min?: number; max?: number; step?: number; required?: boolean }
  | { key: string; label: string; type: "select"; options: { value: string; label: string }[]; required?: boolean }
  | { key: string; label: string; type: "bool" }
  | { key: string; label: string; type: "side"; required?: boolean }
  | { key: string; label: string; type: "section"; sideKey: string; required?: boolean }
  | { key: string; label: string; type: "crop"; sideKey: string }
  | { key: string; label: string; type: "seg"; withX?: boolean }
  | { key: string; label: string; type: "lines"; max: number; itemMax: number }
  | { key: string; label: string; type: "rows"; max: number; fields: Field[]; addLabel: string; timed?: boolean }
  | { key: string; label: string; type: "regions" }
  | { key: string; label: string; type: "stops" };

export const VIEW_OPTIONS = [
  { value: "world", label: "World" },
  { value: "europe", label: "Europe" },
  { value: "middle_east", label: "Middle East" },
  { value: "central_asia", label: "Central Asia" },
  { value: "south_asia", label: "South Asia" },
  { value: "east_asia", label: "East Asia" },
  { value: "africa", label: "Africa" },
  { value: "americas", label: "Americas" },
  { value: "fit", label: "Fit to selection" },
];

const opts = (pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }));
const caption: Field = { key: "caption", label: "Caption at the bottom", type: "text", max: 160 };

export const KIND_FORMS: Record<string, Field[]> = {
  // ---------------------------------------------------------------- cards
  clip: [
    { key: "side", label: "Side", type: "side", required: true },
    { key: "section", label: "Section", type: "section", sideKey: "side", required: true },
    { key: "speed", label: "Speed (1 = real time)", type: "number", min: 0.25, max: 8, step: 0.25 },
    { key: "crop", label: "Close-up", type: "crop", sideKey: "side" },
    { key: "arrows", label: "Arrow notes", type: "rows", max: 3, addLabel: "Add a note", fields: [{ key: "text", label: "Note", type: "text", max: 60, required: true }] },
    { key: "title", label: "Small title", type: "text", max: 120 },
    { key: "finished", label: "Frames shown are from its finished video", type: "bool" },
    caption,
  ],
  split: [
    { key: "a", label: "Left", type: "seg" },
    { key: "b", label: "Right", type: "seg" },
    { key: "hi", label: "Highlight the winner", type: "select", options: opts([["none", "None"], ["a", "Left"], ["b", "Right"]]) },
    { key: "badges", label: "Badge text (left, then right)", type: "lines", max: 2, itemMax: 60 },
    { key: "top", label: "Top line", type: "text", max: 120 },
    caption,
  ],
  chat: [
    { key: "style", label: "Window style", type: "select", options: opts([["light", "Light"], ["dark", "Dark"]]) },
    { key: "head", label: "Window title", type: "text", max: 120 },
    { key: "user", label: "The user's message", type: "long", max: 600 },
    {
      key: "msgs",
      label: "Messages",
      type: "rows",
      max: 10,
      addLabel: "Add a message",
      fields: [
        { key: "kind", label: "Kind", type: "select", options: opts([["normal", "Normal"], ["tool", "Tool step"], ["highlight", "Highlight"], ["images", "Image strip"]]), required: true },
        { key: "text", label: "Text", type: "long", max: 600 },
        { key: "side", label: "Side (image strip)", type: "side" },
        { key: "section", label: "Section (image strip)", type: "section", sideKey: "side" },
      ],
    },
    { key: "widgets", label: "Widgets (e.g. a timer)", type: "rows", max: 3, addLabel: "Add a widget", fields: [{ key: "label", label: "Label", type: "text", max: 40 }, { key: "big", label: "Big value", type: "text", max: 20 }, { key: "small", label: "Small line", type: "text", max: 40 }] },
    caption,
  ],
  list: [
    { key: "title", label: "Title", type: "text", max: 120 },
    { key: "items", label: "Items (one per line; start with ✓ or ✗ to mark it)", type: "lines", max: 8, itemMax: 160 },
    { key: "quote", label: "Quote", type: "long", max: 300 },
    { key: "quote_by", label: "Quote by", type: "text", max: 80 },
    caption,
  ],
  timers: [
    { key: "label", label: "Label", type: "text", max: 120 },
    { key: "rows", label: "Timers", type: "rows", max: 3, addLabel: "Add a timer", fields: [{ key: "side", label: "Side", type: "side", required: true }, { key: "time", label: "Time", type: "text", max: 20, required: true }, { key: "status", label: "Status", type: "text", max: 60 }] },
    caption,
  ],
  bars: [
    { key: "title", label: "Title", type: "text", max: 120 },
    {
      key: "rows",
      label: "Rows",
      type: "rows",
      max: 8,
      addLabel: "Add a row",
      fields: [
        { key: "label", label: "Label", type: "text", max: 80, required: true },
        { key: "value", label: "Value", type: "number", min: 0, required: true },
        { key: "colour", label: "Colour", type: "select", options: opts([["blue", "Blue"], ["orange", "Orange"], ["green", "Green"], ["red", "Red"], ["grey", "Grey"]]) },
        { key: "text", label: "Shown value", type: "text", max: 40 },
      ],
    },
    caption,
  ],
  meter: [
    { key: "pct", label: "Percent", type: "number", min: 0, max: 100, required: true },
    { key: "label", label: "Label", type: "text", max: 80 },
    { key: "note", label: "Small note", type: "text", max: 160 },
    caption,
  ],
  counter: [
    { key: "n", label: "Number", type: "number", required: true },
    { key: "label", label: "Label", type: "text", max: 80 },
    caption,
  ],
  score: [
    { key: "side", label: "Side", type: "side" },
    { key: "section", label: "Section shown behind (optional)", type: "section", sideKey: "side" },
    { key: "score", label: "Score (e.g. 7/10)", type: "text", max: 20, required: true },
    { key: "note", label: "Note", type: "text", max: 120 },
    { key: "rows", label: "Rows", type: "rows", max: 6, addLabel: "Add a row", fields: [{ key: "kind", label: "Kind", type: "select", options: opts([["good", "Good"], ["weak", "Weak"], ["missing", "Missing"]]), required: true }, { key: "text", label: "Text", type: "text", max: 160, required: true }] },
    caption,
  ],
  title: [
    { key: "big", label: "Big text", type: "text", max: 80, required: true },
    { key: "sub", label: "Small line", type: "text", max: 120 },
    { key: "side", label: "Side chip", type: "side" },
    caption,
  ],
  prompt: [
    { key: "title", label: "Title", type: "text", max: 120 },
    { key: "text", label: "Prompt text (types itself)", type: "long", max: 1200, required: true },
    { key: "chip", label: "Chip", type: "text", max: 40 },
    caption,
  ],
  hook: [
    { key: "a", label: "Left video", type: "seg", withX: true },
    { key: "b", label: "Right video", type: "seg", withX: true },
    { key: "captions", label: "Captions (pop on the word)", type: "rows", max: 12, addLabel: "Add a caption", timed: true, fields: [{ key: "text", label: "Words", type: "text", max: 120, required: true }, { key: "at", label: "At (s)", type: "number", min: 0, max: 60, step: 0.01, required: true }, { key: "big", label: "Big", type: "bool" }] },
    { key: "labels", label: "Side labels", type: "rows", max: 3, addLabel: "Add a label", timed: true, fields: [{ key: "side", label: "Side", type: "side", required: true }, { key: "sub", label: "Small line", type: "text", max: 60 }, { key: "at", label: "At (s)", type: "number", min: 0, max: 60, step: 0.01, required: true }] },
    { key: "badges", label: "Badges (time or score)", type: "rows", max: 6, addLabel: "Add a badge", timed: true, fields: [{ key: "side", label: "Side", type: "side", required: true }, { key: "big", label: "Big", type: "text", max: 20, required: true }, { key: "small", label: "Small", type: "text", max: 40 }, { key: "at", label: "At (s)", type: "number", min: 0, max: 60, step: 0.01, required: true }] },
  ],
  // ---------------------------------------------------------------- maps
  map_region: [
    { key: "regions", label: "Countries and regions", type: "regions" },
    { key: "label", label: "Label", type: "text", max: 80 },
    { key: "view_from", label: "Start view", type: "select", options: VIEW_OPTIONS },
    { key: "view_to", label: "End view", type: "select", options: VIEW_OPTIONS },
  ],
  map_route: [
    { key: "stops", label: "Stops in order", type: "stops" },
    { key: "view_from", label: "Start view", type: "select", options: VIEW_OPTIONS },
    { key: "view_to", label: "End view", type: "select", options: VIEW_OPTIONS },
  ],
  photo_full: [
    { key: "photo_query", label: "Photo search words", type: "text", max: 120, required: true },
    { key: "move", label: "Move", type: "select", options: opts([["push_in", "Push in"], ["pull_out", "Pull out"], ["pan_left", "Pan left"], ["pan_right", "Pan right"]]) },
    caption,
  ],
  photo_pair: [
    { key: "a_query", label: "Left photo search words", type: "text", max: 120, required: true },
    { key: "b_query", label: "Right photo search words", type: "text", max: 120, required: true },
    caption,
  ],
  date_card: [
    { key: "date", label: "Big year or date", type: "text", max: 40, required: true },
    { key: "label", label: "Small line", type: "text", max: 160 },
  ],
  quote_card: [
    { key: "quote", label: "Quote", type: "long", max: 400, required: true },
    { key: "source", label: "Source line (required)", type: "text", max: 160, required: true },
  ],
  title_card: [
    { key: "big", label: "Big text", type: "text", max: 80, required: true },
    { key: "sub", label: "Small line", type: "text", max: 120 },
  ],
};

/** Looks whose scenes get a form (others keep the Phase 7 panel only). */
export function hasForm(look: string, kind: string): boolean {
  return (look === "cards" || look === "maps") && Boolean(KIND_FORMS[kind]);
}

/** Problems that stop a form from saving, in plain words (the schema check on the server says the rest). */
export function formProblems(kind: string, spec: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of KIND_FORMS[kind] ?? []) {
    if (!("required" in f) || !f.required) continue;
    const v = spec[f.key];
    if (v === undefined || v === null || (typeof v === "string" && !v.trim())) out.push(`${f.label.replace(/ \(.*\)$/, "")} is needed.`);
  }
  if (kind === "quote_card" && !String(spec.source ?? "").trim() && !out.some((x) => x.startsWith("Source line"))) out.push("Source line is needed.");
  if (kind === "map_region" && !(Array.isArray(spec.regions) && spec.regions.length)) out.push("Pick at least one country or region.");
  if (kind === "map_route" && !(Array.isArray(spec.stops) && spec.stops.length >= 2)) out.push("A route needs at least two stops.");
  return out;
}

/** Cards title scenes are short: over 3 seconds shows a warning (it still saves). */
export function titleWarning(look: string, kind: string, seconds: number): string | null {
  return look === "cards" && kind === "title" && seconds > 3.05 ? `Title scenes work best at 3 s or less (this one is ${seconds.toFixed(1)} s).` : null;
}

/** The words spoken inside [t0, t1), times made relative to t0. */
export function wordsInScene(words: WordTime[], t0: number, t1: number): WordTime[] {
  return words.filter(([, s]) => s >= t0 - 0.01 && s < t1).map(([w, s, e]) => [w, Math.round((s - t0) * 100) / 100, Math.round((e - t0) * 100) / 100]);
}

/** A pop time (scene seconds) moved to the start of the nearest word. */
export function snapToWord(at: number, sceneWords: WordTime[]): number {
  if (!sceneWords.length || !Number.isFinite(at)) return Math.max(0, at || 0);
  let best = sceneWords[0]![1];
  for (const [, s] of sceneWords) if (Math.abs(s - at) < Math.abs(best - at)) best = s;
  return best;
}

/** Hook captions from the voice: short phrases (up to 4 words, split after punctuation), each popping on its first word. */
export function hookCaptions(sceneWords: WordTime[], maxWords = 4): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let cur: WordTime[] = [];
  const flush = () => {
    if (cur.length) out.push({ text: cur.map((w) => w[0]).join(" ").slice(0, 120), at: cur[0]![1] });
    cur = [];
  };
  for (const w of sceneWords) {
    cur.push(w);
    if (cur.length >= maxWords || /[.!?,;:]$/.test(w[0])) flush();
  }
  flush();
  return out.slice(0, 12);
}

/** List items typed one per line; a leading ✓ / ✗ / • sets its mark. */
export function listFromLines(text: string): { items: string[]; marks: string[] } {
  const items: string[] = [];
  const marks: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([✓✔✗✘•])\s*(.*)$/u.exec(line);
    const mark = !m ? "none" : m[1] === "✓" || m[1] === "✔" ? "check" : m[1] === "✗" || m[1] === "✘" ? "cross" : "dot";
    items.push((m ? m[2]! : line).slice(0, 160));
    marks.push(mark);
  }
  return { items: items.slice(0, 8), marks: marks.slice(0, 8) };
}

export function linesFromList(items: unknown, marks: unknown): string {
  const it = Array.isArray(items) ? items.map(String) : [];
  const mk = Array.isArray(marks) ? marks.map(String) : [];
  return it.map((t, i) => `${mk[i] === "check" ? "✓ " : mk[i] === "cross" ? "✗ " : mk[i] === "dot" ? "• " : ""}${t}`).join("\n");
}
