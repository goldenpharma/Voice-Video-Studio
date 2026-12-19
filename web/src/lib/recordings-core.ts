/**
 * Recordings for the cards look (Phase 10): the sides of a comparison video (A, B and optional C), their screen
 * recordings, the sections members mark on a scrubber and the named close-ups. Pure (safe for tests and the browser).
 */

export const SIDE_SLOTS = ["A", "B", "C"] as const;
export type SideSlot = (typeof SIDE_SLOTS)[number];

export const SIDE_COLOURS = ["blue", "orange", "green", "red", "grey"] as const;
export type SideColour = (typeof SIDE_COLOURS)[number];

/** The cards look's colours (worker/studio_worker/render/engines/cards.py COLOURS), for the swatches. */
export const COLOUR_HEX: Record<SideColour, string> = { blue: "#285CB4", orange: "#D67828", green: "#288C50", red: "#D03F2D", grey: "#808084" };
export const COLOUR_NAMES: Record<SideColour, string> = { blue: "Blue", orange: "Orange", green: "Green", red: "Red", grey: "Grey" };

export const DEFAULT_SIDES: Record<SideSlot, { name: string; colour: SideColour }> = {
  A: { name: "SIDE A", colour: "blue" },
  B: { name: "SIDE B", colour: "orange" },
  C: { name: "SIDE C", colour: "green" },
};

export const PRIVATE_TICK = "I checked this recording for private details (emails, keys, addresses)";
export const PRIVATE_NEEDED = "Tick that you checked this recording for private details (emails, keys, addresses).";
export const NO_RECORDINGS = "Upload the screen recording of each test run. Scenes that show footage need them.";
export const RECORDING_EXPIRED = "Deleted by the 10-day cleanup — upload again.";

export const MIN_SECTION = 0.2;
export const MAX_SECTIONS = 40;
export const MAX_CROPS = 12;

export type Section = { id: string; name: string; t0: number; t1: number; sort: number };
export type CropBox = { x0: number; y0: number; x1: number; y1: number };
export type Crop = { id: string; name: string; box: CropBox };

export function isSlot(v: unknown): v is SideSlot {
  return SIDE_SLOTS.includes(v as SideSlot);
}

export function isColour(v: unknown): v is SideColour {
  return SIDE_COLOURS.includes(v as SideColour);
}

/** Side name as it is drawn (capitals, at most 40 characters), or an error. */
export function cleanSideName(v: unknown): { ok: true; name: string } | { ok: false; error: string } {
  const name = String(v ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "Type a name for this side (for example CLAUDE APP)." };
  if (name.length > 40) return { ok: false, error: "Keep the side name to 40 characters." };
  return { ok: true, name };
}

/** "0:14.5", "14.5", "1:02:03.25" → seconds; null when it cannot be read. */
export function parseClock(text: string): number | null {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const m = /^(?:(\d+):)?(?:(\d{1,3}):)?(\d{1,5}(?:\.\d{1,3})?)$/.exec(t);
  if (!m) return null;
  const parts = [m[1], m[2], m[3]].filter((x): x is string => x !== undefined).map(Number);
  if (parts.length > 1 && parts[parts.length - 1]! >= 60) return null;
  if (parts.length === 3 && parts[1]! >= 60) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

/** 14.5 → "0:14.5" (tenths), for section times. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds * 10) / 10);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const whole = Math.floor(rest);
  const tenth = Math.round((rest - whole) * 10);
  return `${m}:${String(whole).padStart(2, "0")}${tenth ? `.${tenth}` : ""}`;
}

/** A section the member marked: name 1–60 characters, inside the recording, at least 0.2 s long. */
export function sectionProblem(s: { name: unknown; t0: unknown; t1: unknown }, duration: number | null): string | null {
  const name = String(s.name ?? "").trim();
  if (!name) return "Name this section (for example “Step 3 — gears”).";
  if (name.length > 60) return "Keep the section name to 60 characters.";
  const t0 = Number(s.t0);
  const t1 = Number(s.t1);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return "Mark the start and the end of the section.";
  if (t0 < 0) return "The start cannot be before 0:00.";
  if (t1 <= t0 + MIN_SECTION) return "The end must be after the start (at least 0.2 s).";
  if (duration !== null && duration > 0 && t1 > duration + 0.05) return `The end is after the recording ends (${clockText(duration)}).`;
  return null;
}

/** A close-up box in source pixels, inside the recording's frame and at least 32 px each way. */
export function cropProblem(name: unknown, box: unknown, width: number | null, height: number | null): string | null {
  const n = String(name ?? "").trim();
  if (!n) return "Name this close-up (for example “anchor close-up”).";
  if (n.length > 40) return "Keep the close-up name to 40 characters.";
  if (!box || typeof box !== "object") return "Drag a box on the frame.";
  const b = box as Record<string, unknown>;
  const v = ["x0", "y0", "x1", "y1"].map((k) => Number(b[k]));
  if (v.some((x) => !Number.isFinite(x))) return "Drag a box on the frame.";
  const [ax, ay, bx, by] = v as [number, number, number, number];
  const [x0, y0, x1, y1] = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  if (x0 < 0 || y0 < 0 || (width && x1 > width + 1) || (height && y1 > height + 1)) return "Keep the box inside the frame.";
  if (x1 - x0 < 32 || y1 - y0 < 32) return "Make the box bigger.";
  return null;
}

export function normaliseBox(b: CropBox): CropBox {
  return { x0: Math.round(Math.min(b.x0, b.x1)), y0: Math.round(Math.min(b.y0, b.y1)), x1: Math.round(Math.max(b.x0, b.x1)), y1: Math.round(Math.max(b.y0, b.y1)) };
}

/**
 * Where an `object-contain` picture of width×height is drawn inside a 16:9 box, in percent of the box (letterboxing
 * taken into account). The crop helper measures the pointer against this rectangle, not the whole box.
 */
export function containedRect(width: number, height: number, boxAspect = 16 / 9): { left: number; top: number; width: number; height: number } {
  const a = width > 0 && height > 0 ? width / height : boxAspect;
  if (a >= boxAspect) {
    const h = (boxAspect / a) * 100;
    return { left: 0, top: (100 - h) / 2, width: 100, height: h };
  }
  const w = (a / boxAspect) * 100;
  return { left: (100 - w) / 2, top: 0, width: w, height: 100 };
}

/** Snap a box (source pixels) to a 16:9 shape around its centre, so a close-up fills a card without bars. */
export function snapBox(b: CropBox, width: number, height: number): CropBox {
  const n = normaliseBox(b);
  let w = n.x1 - n.x0;
  let h = n.y1 - n.y0;
  if (w / Math.max(1, h) > 16 / 9) h = (w * 9) / 16;
  else w = (h * 16) / 9;
  w = Math.min(w, width);
  h = Math.min(h, height);
  const cx = Math.min(Math.max((n.x0 + n.x1) / 2, w / 2), width - w / 2);
  const cy = Math.min(Math.max((n.y0 + n.y1) / 2, h / 2), height - h / 2);
  return normaliseBox({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 });
}

/** Kinds that show a side's recording (cards look); their footage comes from the sides, not from scene slots. */
export const SIDE_FOOTAGE_KINDS = ["clip", "split", "score", "hook", "chat"] as const;

/** (side, section) pairs a cards scene shows footage from ('' when no section is picked). Same as the worker's qc_looks. */
export function footageRefs(kind: string, spec: Record<string, unknown>): { side: SideSlot; section: string }[] {
  const s = spec ?? {};
  const slot = (v: unknown, d: SideSlot): SideSlot => (isSlot(String(v ?? "").toUpperCase()) ? (String(v).toUpperCase() as SideSlot) : d);
  if (kind === "clip") return [{ side: slot(s.side, "A"), section: String(s.section ?? "") }];
  if (kind === "score" && s.section) return [{ side: slot(s.side, "A"), section: String(s.section) }];
  if (kind === "recording" && s.side) return [{ side: slot(s.side, "A"), section: String(s.section ?? "") }];
  if (kind === "split" || kind === "hook") {
    return (["a", "b"] as const).map((k) => {
      const g = (s[k] && typeof s[k] === "object" ? s[k] : {}) as Record<string, unknown>;
      return { side: slot(g.side, k === "a" ? "A" : "B"), section: String(g.section ?? "") };
    });
  }
  if (kind === "chat" && Array.isArray(s.msgs)) {
    return (s.msgs as Record<string, unknown>[]).filter((m) => m && m.kind === "images").map((m) => ({ side: slot(m.side, "A"), section: String(m.section ?? "") }));
  }
  return [];
}

export type SideForCheck = { slot: SideSlot; name: string; hasRecording: boolean; gone: boolean; sections: string[] };

/** Footage problems of a cards plan, in plain words with the scene number (the full video cannot be built with any). */
export function footageProblems(scenes: { idx: number; kind: string; spec: Record<string, unknown> }[], sides: SideForCheck[]): string[] {
  const out: string[] = [];
  for (const sc of scenes) {
    for (const r of footageRefs(sc.kind, sc.spec)) {
      const side = sides.find((x) => x.slot === r.side);
      const name = side?.name ?? `side ${r.side}`;
      if (!side || !side.hasRecording) out.push(`Scene ${sc.idx} shows ${name}, which has no recording yet. Upload it on the Photos tab → Recordings.`);
      else if (side.gone) out.push(`Scene ${sc.idx} shows ${name}, whose recording was deleted by the 10-day cleanup. Upload it again on the Photos tab → Recordings.`);
      else if (!r.section) out.push(`Scene ${sc.idx}: pick a section of ${name}.`);
      else if (!side.sections.includes(r.section)) out.push(`Scene ${sc.idx}: section “${r.section}” is not marked on ${name}.`);
      else continue;
      break;
    }
  }
  return out;
}
