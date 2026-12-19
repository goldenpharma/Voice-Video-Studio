/**
 * Upload pack (Phase 15): thumbnail checks. Pure (browser, server, tests).
 *
 * Rule 13: the owner makes up to 3 thumbnails in ChatGPT or Gemini and uploads them. Changed by the owner 15/12/2026:
 * an automatic video's thumbnails are drawn by the studio from the video's real photos plus big words (made_with
 * "other", no person as maker — shown as "Made by the studio"); the owner's uploads replace them.
 * Each must be exactly 1280 × 720, JPG or PNG, at most 2 MB (YouTube's limit, A15.1). They are judged at 246 px wide,
 * YouTube's browse size, where more than about six words is hard to read (upload skill). Two near-identical pictures
 * (perceptual hash distance under 10) teach nothing in an A/B test (warning only, A15.3).
 */
import { formatBytes } from "@/lib/format";
import type { Slot } from "@/lib/upload/titles";

export const THUMB_W = 1280;
export const THUMB_H = 720;
export const THUMB_MAX_BYTES = 2 * 1024 * 1024;
export const BROWSE_WIDTH = 246;
export const WORDS_MAX = 6;
export const NEAR_DISTANCE = 10;
export const THUMB_EXTS = ["jpg", "jpeg", "png"] as const;
export const MADE_WITH = { chatgpt: "ChatGPT", gemini: "Gemini", other: "Other" } as const;
export type MadeWith = keyof typeof MADE_WITH;
export type ImageFormat = "jpeg" | "png" | "webp" | "gif" | "other";

export type ThumbFacts = { width: number | null; height: number | null; bytes: number | null; format: ImageFormat | null };

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The size line: "1280 × 720 — correct", or what is wrong. */
export function sizeLine(f: Pick<ThumbFacts, "width" | "height">): { ok: boolean; text: string } {
  if (!f.width || !f.height) return { ok: false, text: "Size not read yet." };
  if (f.width === THUMB_W && f.height === THUMB_H) return { ok: true, text: `${THUMB_W} × ${THUMB_H} — correct` };
  return { ok: false, text: `${f.width} × ${f.height} — must be exactly ${THUMB_W} × ${THUMB_H}` };
}

export function bytesLine(bytes: number | null): { ok: boolean; text: string } {
  if (bytes === null) return { ok: true, text: "" };
  if (bytes > THUMB_MAX_BYTES) return { ok: false, text: `Too big for YouTube (${mb(bytes)}). Save it as JPG and upload again.` };
  return { ok: true, text: formatBytes(bytes) };
}

/** The first problem in plain words, or null when the thumbnail is ready for YouTube. */
export function thumbProblem(f: ThumbFacts): string | null {
  if (f.format && f.format !== "jpeg" && f.format !== "png") return "Upload a JPG or PNG picture.";
  const s = sizeLine(f);
  if (!s.ok) return s.text;
  const b = bytesLine(f.bytes);
  if (!b.ok) return b.text;
  return null;
}

/** Width, height and format from the first bytes of a PNG or JPEG file (no decoding). Null when not found. */
export function readImageSize(buf: Uint8Array): { width: number; height: number; format: ImageFormat } | null {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20), format: "png" };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1]!;
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = (buf[i + 2]! << 8) | buf[i + 3]!;
      const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (sof) return { height: (buf[i + 5]! << 8) | buf[i + 6]!, width: (buf[i + 7]! << 8) | buf[i + 8]!, format: "jpeg" };
      if (marker === 0xda || len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  if (buf.length >= 12 && String.fromCharCode(...buf.slice(0, 4)) === "RIFF" && String.fromCharCode(...buf.slice(8, 12)) === "WEBP") return { width: 0, height: 0, format: "webp" };
  if (buf.length >= 6 && String.fromCharCode(...buf.slice(0, 3)) === "GIF") return { width: buf[6]! | (buf[7]! << 8), height: buf[8]! | (buf[9]! << 8), format: "gif" };
  return null;
}

export function hammingHex(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      n += x & 1;
      x >>= 1;
    }
  }
  return n;
}

/** "A and B look almost the same. …" for each near-identical pair (both must have a picture hash). */
export function nearPairs(thumbs: { slot: Slot; phash: string | null }[]): string[] {
  const out: string[] = [];
  const list = thumbs.filter((t) => t.phash && /^[0-9a-f]{16}$/.test(t.phash)).sort((a, b) => a.slot.localeCompare(b.slot));
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++)
      if (hammingHex(list[i]!.phash!, list[j]!.phash!) < NEAR_DISTANCE) out.push(`${list[i]!.slot} and ${list[j]!.slot} look almost the same. A/B tests need clearly different pictures.`);
  return out;
}

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

export function wordsWarning(text: string): string | null {
  return countWords(text) > WORDS_MAX ? "More than about six words is hard to read at this size." : null;
}

export type ThumbState = { slot: Slot; ok: boolean; gone: boolean };

/** Step 8 (A15.2): A is there and correct, and both manual ticks are on. B and C are recommended, not required. */
export function thumbsReady(thumbs: ThumbState[], ticks: { spelling: boolean; readable: boolean }): { ok: boolean; problems: string[]; notes: string[] } {
  const a = thumbs.find((t) => t.slot === "A");
  const problems: string[] = [];
  if (!a || a.gone) problems.push(a?.gone ? "Thumbnail A was deleted by the 10-day cleanup. Upload it again." : "Add thumbnail A.");
  else if (!a.ok) problems.push("Thumbnail A must be exactly 1280 × 720, JPG or PNG, up to 2 MB.");
  if (!ticks.spelling) problems.push("Tick “I checked the spelling on each thumbnail”.");
  if (!ticks.readable) problems.push("Tick “Each is readable at small size”.");
  const notes: string[] = [];
  const ready = (s: Slot) => thumbs.some((t) => t.slot === s && t.ok && !t.gone);
  if (!ready("B") || !ready("C")) notes.push("Add B and C for the A/B test.");
  return { ok: problems.length === 0, problems, notes };
}

export function thumbExt(fileName: string): "jpg" | "png" | null {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "jpg" || ext === "jpeg") return "jpg";
  if (ext === "png") return "png";
  return null;
}
