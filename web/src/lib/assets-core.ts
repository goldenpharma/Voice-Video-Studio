/**
 * Photos & media (Phase 8): the quality gate, scene slots, search words, treatments, file checks and credits.
 * Pure (safe for tests and the browser). The gate matches worker/studio_worker/assets/quality.py
 * (shared/photo-gate-vectors.json).
 *
 * Rule 2: real photos for physical objects. Rule 18: reject below sharpness ~90; narrower than ~2,400 px is used
 * smaller (photo card, cut-out or portrait pan), never full screen; the numbers are always said.
 * There is no rule about people, faces or animals.
 */
import { PHOTO_KINDS, RECORDING_KINDS } from "@/lib/scenes/schema";
import { SIDE_FOOTAGE_KINDS } from "@/lib/recordings-core";

export const MIN_SHARPNESS = 90;
export const FULL_WIDTH = 2400;
export const SMALL_SCALE = 1.15;

export type Gate = "pass" | "small_only" | "reject" | "not_checked";
export type AssetKind = "photo" | "recording" | "ai_picture" | "ai_clip" | "music";
export type AssetSource = "wikimedia" | "openverse" | "upload" | "link" | "ai";
export type Treatment = "full" | "photo_card" | "cutout" | "portrait_pan";
export type Slot = "main" | "a" | "b";

export const ASSET_KINDS: AssetKind[] = ["photo", "recording", "ai_picture", "ai_clip", "music"];
export const KIND_NAMES: Record<AssetKind, string> = { photo: "Photo", recording: "Recording", ai_picture: "AI picture", ai_clip: "AI clip", music: "Music" };
export const SOURCE_NAMES: Record<AssetSource, string> = { wikimedia: "Wikimedia Commons", openverse: "Openverse", upload: "Upload", link: "Link", ai: "AI" };

export const TREATMENT_LABELS: Record<Treatment, string> = {
  full: "Full screen push-in",
  photo_card: "Photo card",
  cutout: "Cut-out",
  portrait_pan: "Portrait pan",
};

/** 1,25,000 style grouping. */
export function indian(n: number): string {
  const neg = n < 0;
  let s = String(Math.trunc(Math.abs(n)));
  if (s.length > 3) {
    let head = s.slice(0, -3);
    const tail = s.slice(-3);
    const parts: string[] = [];
    while (head.length > 2) {
      parts.unshift(head.slice(-2));
      head = head.slice(0, -2);
    }
    if (head) parts.unshift(head);
    s = `${parts.join(",")},${tail}`;
  }
  return (neg ? "-" : "") + s;
}

export function gateFor(width: number, sharpness: number): Exclude<Gate, "not_checked"> {
  if (sharpness < MIN_SHARPNESS) return "reject";
  if (width < FULL_WIDTH) return "small_only";
  return "pass";
}

export function maxDrawWidth(width: number, gate: string): number | null {
  return gate === "small_only" || (gate === "reject" && width < FULL_WIDTH) ? Math.trunc(width / SMALL_SCALE) : null;
}

export function widthLine(width: number): string {
  return width >= FULL_WIDTH
    ? `Width ${indian(width)} px — good for full screen`
    : `Width ${indian(width)} px — too narrow for full screen (needs about 2,400). It will be used smaller, as a photo card.`;
}

export function sharpnessLine(sharpness: number): string {
  const n = indian(Math.floor(sharpness));
  return sharpness >= MIN_SHARPNESS ? `Sharpness ${n} — good` : `Sharpness ${n} — too blurry (needs 90). Pick another photo.`;
}

export function qualityLines(width: number, sharpness: number): string[] {
  return [widthLine(width), sharpnessLine(sharpness)];
}

/** Treatments a photo may use. Full screen only when the width passes; portrait pan only for tall photos. */
export function treatmentsFor(a: { kind: string; gate: string; width: number | null; height: number | null }): Treatment[] {
  if (a.kind !== "photo" && a.kind !== "ai_picture") return [];
  if (a.gate === "reject" || a.gate === "not_checked") return [];
  const out: Treatment[] = [];
  if (a.gate === "pass") out.push("full");
  out.push("photo_card", "cutout");
  if ((a.height ?? 0) > (a.width ?? 0)) out.push("portrait_pan");
  return out;
}

export function defaultTreatment(a: { kind: string; gate: string; width: number | null; height: number | null }, sceneKind: string): Treatment | null {
  const allowed = treatmentsFor(a);
  if (!allowed.length) return null;
  if (sceneKind === "doodle" && allowed.includes("photo_card")) return "photo_card";
  if ((a.height ?? 0) > (a.width ?? 0) && allowed.includes("portrait_pan")) return "portrait_pan";
  return allowed.includes("full") ? "full" : "photo_card";
}

/** Why an asset cannot go on a scene (null = it can). The server checks the same thing. */
export function attachProblem(
  a: { kind: string; gate: string; fetch_state: string; width: number | null; height: number | null },
  need: "photo" | "recording",
  treatment: Treatment | null,
): string | null {
  if (a.fetch_state === "fetching") return "This photo is still being checked.";
  if (a.fetch_state === "failed") return "This photo could not be fetched. Pick another photo.";
  if (need === "recording") return a.kind === "recording" ? null : "This scene needs a screen recording.";
  if (a.kind !== "photo") return "This scene needs a real photo.";
  if (a.gate === "reject") return "This photo is too blurry. Pick another photo.";
  if (a.gate === "not_checked") return "This photo is still being checked.";
  if (!treatment) return "Pick how the photo is shown.";
  if (!treatmentsFor(a).includes(treatment)) {
    if (treatment === "full") return "This photo is too narrow for full screen (needs about 2,400 px). Use it as a photo card.";
    return "This treatment does not suit this photo.";
  }
  return null;
}

// ---------------------------------------------------------------- scenes

export type SceneLite = { id: string; idx: number; kind: string; spec: Record<string, unknown>; description: string; needs: string[] };

function items(spec: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(spec.items) ? (spec.items.filter((i) => i && typeof i === "object") as Record<string, unknown>[]) : [];
}

/** What media a scene needs found: a real photo, a screen recording, or nothing here. */
export function mediaNeedFor(kind: string, spec: Record<string, unknown>): "photo" | "recording" | null {
  // Cards footage comes from the sides' recordings (Photos tab → Recordings), not from a recording per scene (Phase 10).
  if ((SIDE_FOOTAGE_KINDS as readonly string[]).includes(kind) || (kind === "recording" && spec?.side)) return null;
  if ((RECORDING_KINDS as readonly string[]).includes(kind)) return "recording";
  if ((PHOTO_KINDS as readonly string[]).includes(kind)) return "photo";
  if (items(spec).some((i) => i.type === "photo_card" || i.type === "cutout")) return "photo";
  return null;
}

/**
 * Rule 18 "or use them smaller": a scene that shows its photo smaller than full screen (a photo card or cut-out
 * inside a drawing, one half of a pair) may take a photo narrower than 2,400 px. Full-screen photo scenes may not.
 */
export function smallPhotoOk(kind: string): boolean {
  return kind !== "photo_full" && kind !== "money_photo";
}

/**
 * "Use" on a search result (or a pasted link): once the photo is fetched and checked, it goes straight on the scene
 * it was picked for, shown the scene's usual way. When it cannot, the reason is said with its numbers.
 */
export function fitForScene(
  a: { kind: string; gate: string; fetch_state: string; width: number | null; height: number | null; sharpness: number | null },
  sceneKind: string,
): { treatment: Treatment } | { why: string } {
  if (a.kind !== "photo") return { why: "This scene needs a real photo." };
  if (a.gate === "not_checked") return { why: "Its size and sharpness could not be checked. Press Fetch again, or pick another photo." };
  if (a.gate === "reject") {
    const n = a.sharpness !== null ? indian(Math.floor(a.sharpness)) : "below 90";
    return { why: `It is too blurry (sharpness ${n}, needs at least 90). Pick a sharper photo.` };
  }
  if (a.gate === "small_only" && !smallPhotoOk(sceneKind)) {
    const w = a.width ? `${indian(a.width)} px wide` : "too narrow";
    return { why: `This scene shows the photo full screen, and this one is too narrow (${w}, needs about 2,400). Pick a bigger photo.` };
  }
  const treatment = defaultTreatment(a, sceneKind);
  const problem = attachProblem(a, "photo", treatment);
  if (problem || !treatment) return { why: problem ?? "Pick how the photo is shown." };
  return { treatment };
}

/** "Find photos for all" checks up to this many photos per slot (worker AUTO_MAX_CANDIDATES). */
export const PHOTO_CHECK_LOOKS_PER_SLOT = 5;

export type PhotoCheckPrices = { inUsdPerMtok: number; outUsdPerMtok: number; usdInr: number };

/**
 * G3: what the Gemini photo check costs for a run. Typical: about 1.5 looks per slot at about 900 tokens in (a
 * 768-px photo and the question) and 60 out. Most: every slot looks at 5 photos at 1,500 in and 300 out — that much
 * is set aside before the run, and the worker stops checking there. The real cost is settled afterwards.
 */
export function photoCheckCost(slots: number, p: PhotoCheckPrices): { typicalInr: number; maxInr: number; maxUsd: number } {
  const usd = (tin: number, tout: number) => (tin * p.inUsdPerMtok + tout * p.outUsdPerMtok) / 1_000_000;
  const n = Math.max(0, Math.floor(slots));
  const maxUsd = n * PHOTO_CHECK_LOOKS_PER_SLOT * usd(1500, 300);
  const r2 = (x: number) => Math.ceil(x * 100) / 100;
  return { typicalInr: r2(n * 1.5 * usd(900, 60) * p.usdInr), maxInr: r2(maxUsd * p.usdInr), maxUsd: Math.ceil(maxUsd * 100000) / 100000 };
}

/** Text saved with a fetched photo that "Use" could not put on its scene (shown on its card). */
export const NOT_ATTACHED_PREFIX = "Not put on the scene: ";

/** "Find photos for all" left this slot empty: the reasons the worker gave, as one short paragraph. */
export function autoPickWhy(reasons: unknown): string | null {
  if (!Array.isArray(reasons)) return null;
  const lines = reasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0).map((r) => r.trim().slice(0, 200));
  if (!lines.length) return "No photo passed the checks.";
  const shown = lines.slice(0, 4);
  return `Not found automatically: ${shown.join(" ")}${lines.length > 4 ? ` (and ${lines.length - 4} more)` : ""}`;
}

/** A4: the line on a pick that Gemini did not look at (it passed the free checks only), from the worker's words. */
export function autoPickUnchecked(unchecked: unknown): string | null {
  return typeof unchecked === "string" && unchecked.trim() ? unchecked.trim().slice(0, 600) : null;
}

/** A4: what the last "Find photos for all" says about Gemini: the plain "Gemini was skipped: …" line, or null. */
export function geminiSkippedNote(result: unknown): string | null {
  const pc = result && typeof result === "object" ? (result as { photo_check?: unknown }).photo_check : null;
  if (!pc || typeof pc !== "object") return null;
  const { stopped, note } = pc as { stopped?: unknown; note?: unknown };
  if (typeof note === "string" && note.trim()) return note.trim().slice(0, 800);
  if (typeof stopped === "string" && stopped.trim()) return `Gemini was skipped: ${stopped.trim().slice(0, 600)}`;
  return null;
}

const PHONE_BRANDS = new Set(
  ("lg samsung apple iphone nokia motorola moto htc sony ericsson blackberry google pixel huawei xiaomi oneplus oppo vivo " +
    "nextel palm kyocera sanyo siemens alcatel asus zte lenovo nexus galaxy optimus razr treo").split(" "),
);
const PHONE_WORDS = /\b(phone|phones|smartphone|handset|iphone|cellphone|mobile)\b/i;
const MODEL_FILLER = new Set(
  ("a an the of and with in on at for close closeup up shot photo photograph image picture view front back rear side top screen " +
    "display lit design detail details panel smartphone phone phones mobile cell handset device black white silver grey gray red " +
    "blue gold pink home review modern old vintage new original first generation box boot logo menu touchscreen camera keyboard " +
    "keypad open closed hand held holding").split(" "),
);

/**
 * "Find photos for all" found nothing for a phone scene: a photo already picked for the same phone model may be reused.
 * The model words are the brand and model words, in any order, without plain words like "phone", "screen", "back".
 * Null when the words do not name a phone brand plus a model.
 */
export function phoneModelWords(words: string): string[] | null {
  const tokens = words.toLowerCase().replace(/[^a-z0-9+ ]+/g, " ").split(/\s+/).filter(Boolean);
  if (!tokens.some((t) => PHONE_BRANDS.has(t))) return null;
  if (!PHONE_WORDS.test(words) && !tokens.some((t) => /\d/.test(t))) return null;
  const core = [...new Set(tokens.filter((t) => !MODEL_FILLER.has(t)))].sort();
  if (core.length < 2 || core.every((t) => PHONE_BRANDS.has(t))) return null;
  return core;
}

/**
 * Same phone? One side's model words all appear in the other's ("LG Optimus 2X back plastic" and "LG Optimus 2X"),
 * and model numbers agree: a plain number must match exactly ("G Flex 2" is not "G Flex"); a model code like KG800
 * may be missing on one side ("LG Chocolate phone" and "LG Chocolate KG800").
 */
export function samePhoneModel(a: string, b: string): boolean {
  const x = phoneModelWords(a);
  const y = phoneModelWords(b);
  if (!x || !y) return false;
  const [small, big] = x.length <= y.length ? [x, y] : [y, x];
  if (!small.every((t) => big.includes(t))) return false;
  const numbers = (t: string[]) => t.filter((w) => /^\d+$/.test(w)).join(" ");
  if (numbers(x) !== numbers(y)) return false;
  const codes = (t: string[]) => t.filter((w) => /\d/.test(w) && !/^\d+$/.test(w)).join(" ");
  return codes(x) === codes(y) || codes(small) === "";
}

export function slotsFor(kind: string): Slot[] {
  return kind === "photo_pair" || kind === "split" ? ["a", "b"] : ["main"];
}

export const SLOT_LABELS: Record<Slot, string> = { main: "", a: "Left", b: "Right" };

/** The search words for one slot: the planner's photo words, else the photo item's name, else the description. */
export function searchWordsFor(s: Pick<SceneLite, "kind" | "spec" | "description">, slot: Slot): string {
  const spec = s.spec ?? {};
  const pick = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let w = "";
  if (slot === "a") w = pick(spec.a_query);
  else if (slot === "b") w = pick(spec.b_query);
  if (!w) w = pick(spec.photo_query);
  if (!w) {
    const it = items(spec).find((i) => i.type === "photo_card" || i.type === "cutout");
    w = pick(it?.name) || pick(it?.text);
  }
  if (!w) w = pick(s.description);
  return w.slice(0, 120);
}

export type SlotState = "to_find" | "picked" | "auto_picked" | "rejected" | "owner_needed";

export const SLOT_STATE_LABELS: Record<SlotState, string> = {
  to_find: "To find",
  picked: "Picked",
  auto_picked: "Picked — please check",
  rejected: "Rejected by quality",
  owner_needed: "Owner photo needed",
};

export function slotState(row: { state: string; asset_id: string | null } | null, latestTriedGate: string | null): SlotState {
  if (row?.asset_id && row.state === "auto_picked") return "auto_picked";
  if (row?.asset_id) return "picked";
  if (row?.state === "owner_needed") return "owner_needed";
  if (latestTriedGate === "reject") return "rejected";
  return "to_find";
}

export function topLine(total: number, done: number, label = "photo"): string {
  const toGo = Math.max(0, total - done);
  return `${total} scene${total === 1 ? "" : "s"} need${total === 1 ? "s" : ""} a ${label} · ${done} done · ${toGo} to go`;
}

// ---------------------------------------------------------------- files

export const IMAGE_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
export const VIDEO_TYPES: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
export const IMAGE_MAX_BYTES = 50 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 2 * 1024 ** 3;

export type FileCheck = { ok: true; kind: "photo" | "recording"; ext: string; contentType: string } | { ok: false; error: string };

export function checkMediaFile(name: string, bytes: number): FileCheck {
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  if (ext in IMAGE_TYPES) {
    if (bytes <= 0 || bytes > IMAGE_MAX_BYTES) return { ok: false, error: "Photos can be up to 50 MB. Export a smaller copy and upload it." };
    return { ok: true, kind: "photo", ext: ext === "jpeg" ? "jpg" : ext, contentType: IMAGE_TYPES[ext]! };
  }
  if (ext in VIDEO_TYPES) {
    if (bytes <= 0 || bytes > VIDEO_MAX_BYTES) return { ok: false, error: "Recordings can be up to 2 GB. Export a shorter or smaller copy." };
    return { ok: true, kind: "recording", ext, contentType: VIDEO_TYPES[ext]! };
  }
  return { ok: false, error: "Choose a JPG, PNG or WebP photo, or an MP4, MOV or WebM recording." };
}

// The URL parser already turns numeric spellings (2130706433, 0x7f.1, 127.1) into dotted form, so this catches them too.
// The worker checks again after resolving the name, and on every redirect hop (worker/studio_worker/assets/fetch.py).
const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|0\.\d+\.\d+\.\d+|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|.*\.nip\.io|.*\.sslip\.io|\[.*\])$/i;

/** A pasted image address must be http(s) on the open internet. */
export function linkProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return "Paste the full address of the image, starting with https://";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Paste the full address of the image, starting with https://";
  if (!u.hostname || PRIVATE_HOST.test(u.hostname)) return "That address is not on the open internet.";
  if (url.length > 2000) return "That address is too long.";
  return null;
}

export const LINK_LICENCES = ["Public domain", "CC0", "CC BY", "CC BY-SA", "I have permission"] as const;

// ---------------------------------------------------------------- credits

export type CreditRow = { assetId: string; firstScene: number; title: string; creditLine: string; licence: string; pageUrl: string | null };

export function missingCredit(r: Pick<CreditRow, "creditLine">): boolean {
  return !r.creditLine.trim();
}

/** "Copy as one line" for the description's image credits line. */
export function creditsOneLine(rows: CreditRow[]): string {
  const parts = rows.filter((r) => !missingCredit(r)).map((r) => r.creditLine.trim());
  return parts.length ? `Image credits: ${parts.join("; ")}` : "";
}

export function creditsFullList(rows: CreditRow[]): string {
  return rows
    .filter((r) => !missingCredit(r))
    .map((r) => `- ${r.creditLine.trim()}`)
    .join("\n");
}

export function uploadCredit(isOwner: boolean, name: string): string {
  return isOwner ? "Photo supplied by the owner" : `Photo supplied by ${name}`;
}

// ---------------------------------------------------------------- saved images (owner approved 15/12/2026)

/** Most photos kept in "Saved images". Saved files are never deleted by the 10-day cleanup. */
export const SAVED_IMAGES_LIMIT = 500;

/** Why this photo cannot go into Saved images (null = it can). */
export function saveProblem(a: { kind: string; fetch_state: string; gate: string }, fileHere: boolean, savedCount: number): string | null {
  if (a.kind !== "photo") return "Only photos can be saved for future videos.";
  if (a.fetch_state !== "ready" || a.gate === "not_checked") return "This photo is still being checked.";
  if (a.gate === "reject") return "This photo is too blurry to save. Pick another photo.";
  if (!fileHere) return "This file was already deleted. Get the photo again, then save it.";
  if (savedCount >= SAVED_IMAGES_LIMIT) return `Saved images is full (${SAVED_IMAGES_LIMIT} photos). Remove one you no longer use first.`;
  return null;
}
