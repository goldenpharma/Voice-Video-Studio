/**
 * Phase A6 — Package and Ready, the pure parts (no server imports, so tests and the run page can use them):
 * - the 2–4 big words drawn on each studio thumbnail, taken from its title (free; no extra Claude call);
 * - which of the video's real photos the thumbnails use;
 * - the video's spend split into voice / Claude / photos / other, and the "Ready to schedule" message.
 *
 * Owner rule G2: the run ends at "Ready to schedule". Nothing here schedules, uploads or publishes.
 */
import { formatINR } from "@/lib/format";

// ---------------------------------------------------------------- thumbnail words

export const THUMB_WORDS_MIN = 2;
export const THUMB_WORDS_MAX = 4;

/** Small words that carry nothing on a thumbnail. "Why", "how", numbers and names stay. */
const WEAK = new Set(
  "a an the of to in on for and or with at by from as its it this that these those is was are were be been being your you i my we our their his her into about than then just".split(
    " ",
  ),
);

function cleanToken(t: string): string {
  return t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

/** Strong words first when a title has more than four: a number or year, a name (capital or letters+digits). */
function strength(w: string): number {
  if (/\d/.test(w)) return 3;
  if (/^[A-Z]{2,}$/.test(w) || /[A-Za-z]\d|\d[A-Za-z]/.test(w) || /[a-z][A-Z]/.test(w)) return 2;
  if (/^\p{Lu}/u.test(w)) return 1;
  return 0;
}

/**
 * 2–4 big words from a title, upper case, in the title's own order: the part before a ":" / "|" / " - " when it has
 * at least two words, small words left out, and the strongest words kept when more than four are left.
 */
export function thumbWords(title: string): string {
  const head = title.split(/\s[|–—-]\s|[:|]/)[0] ?? title;
  const pick = (text: string) =>
    text.split(/\s+/).map(cleanToken).filter(Boolean);
  let words = pick(head);
  if (words.length < THUMB_WORDS_MIN) words = pick(title);
  const strong = words.filter((w) => !WEAK.has(w.toLowerCase()));
  let list = strong.length >= THUMB_WORDS_MIN ? strong : words;
  if (list.length > THUMB_WORDS_MAX) {
    const ranked = list
      .map((w, i) => ({ w, i, s: strength(w) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .slice(0, THUMB_WORDS_MAX);
    list = ranked.sort((a, b) => a.i - b.i).map((r) => r.w);
  }
  return list.slice(0, THUMB_WORDS_MAX).join(" ").toUpperCase();
}

// ---------------------------------------------------------------- photos for the thumbnails

export type PhotoChoice = {
  assetId: string;
  path: string;
  firstScene: number;
  width: number | null;
  sharpness: number | null;
  gate: string;
  kind: string;
  source: string;
};

/**
 * Up to 3 of the video's own real photos, best first: photos only (never an AI picture — rule 2), files still kept,
 * the quality gate's full-frame passes before "smaller only", then the widest and sharpest.
 */
export function bestPhotos(list: PhotoChoice[], max = 3): PhotoChoice[] {
  return list
    .filter(
      (p) =>
        p.kind === "photo" &&
        p.source !== "ai" &&
        p.gate !== "reject" &&
        p.path,
    )
    .sort(
      (a, b) =>
        Number(b.gate === "pass") - Number(a.gate === "pass") ||
        (b.width ?? 0) * Math.min(b.sharpness ?? 0, 400) -
          (a.width ?? 0) * Math.min(a.sharpness ?? 0, 400) ||
        a.firstScene - b.firstScene,
    )
    .slice(0, max);
}

// ---------------------------------------------------------------- spend and the Ready message

export type LedgerRow = {
  meter: string;
  provider: string;
  action: string;
  amount_inr: number | string;
  status: string;
};
export type SpendBreakdown = {
  total: number;
  voice: number;
  claude: number;
  photos: number;
  other: number;
};

const VOICE_PROVIDERS = new Set([
  "elevenlabs",
  "google",
  "sarvam",
  "kokoro",
  "chatterbox",
]);

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Which bucket one ledger line goes in (paid + Claude meters only; reserved and final both count, released does not). */
export function spendBucket(
  r: Pick<LedgerRow, "meter" | "provider" | "action">,
): keyof Omit<SpendBreakdown, "total"> {
  if (r.meter === "claude") return "claude";
  const provider = r.provider.toLowerCase();
  const action = r.action.toLowerCase();
  if (provider === "gemini" || action.includes("photo")) return "photos";
  if (VOICE_PROVIDERS.has(provider) && !action.includes("music"))
    return "voice";
  return "other";
}

export function spendBreakdown(rows: LedgerRow[]): SpendBreakdown {
  const out: SpendBreakdown = {
    total: 0,
    voice: 0,
    claude: 0,
    photos: 0,
    other: 0,
  };
  for (const r of rows) {
    if (r.meter !== "paid" && r.meter !== "claude") continue;
    if (r.status !== "reserved" && r.status !== "final") continue;
    const v = Number(r.amount_inr) || 0;
    out[spendBucket(r)] += v;
    out.total += v;
  }
  return {
    total: round2(out.total),
    voice: round2(out.voice),
    claude: round2(out.claude),
    photos: round2(out.photos),
    other: round2(out.other),
  };
}

export const READY_TAIL =
  "Open the Upload tab to schedule — nothing is scheduled until you say yes.";

/** "Ready to schedule: <title A>. Spent ₹X of ₹<cap> (voice ₹a, Claude ₹b, photos ₹c, other ₹d). Open the Upload tab…" */
export function readyMessage(
  title: string,
  spend: SpendBreakdown,
  capInr: number,
): string {
  const parts = `voice ${formatINR(spend.voice)}, Claude ${formatINR(spend.claude)}, photos ${formatINR(spend.photos)}, other ${formatINR(spend.other)}`;
  return `Ready to schedule: ${title.trim() || "your video"}. Spent ${formatINR(spend.total)} of ${formatINR(capInr)} (${parts}). ${READY_TAIL}`;
}
