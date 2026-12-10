import { z } from "zod";

/** Channel profiles: shared types, labels and the edit form schema (no server imports). */

export const LOOKS = ["doodle", "cards", "maps", "painted"] as const;
export type Look = (typeof LOOKS)[number];

export const LOOK_LABELS: Record<Look, string> = {
  doodle: "Whiteboard doodle",
  cards: "Comparison cards",
  maps: "Dark maps",
  painted: "AI-painted",
};

export const LANGUAGE_LABELS: Record<"en-US" | "ta", string> = {
  "en-US": "English (United States)",
  ta: "Tamil",
};

export const ALTERED_LABELS: Record<"yes" | "if_ai_narration", string> = {
  yes: "Yes",
  if_ai_narration: "Yes if narration is AI",
};

/** YouTube categories the channels use (the full list lives in YouTube; these are the common ones). */
export const CATEGORY_LABELS: Record<number, string> = {
  1: "Film & Animation",
  2: "Autos & Vehicles",
  10: "Music",
  15: "Pets & Animals",
  17: "Sports",
  19: "Travel & Events",
  20: "Gaming",
  22: "People & Blogs",
  23: "Comedy",
  24: "Entertainment",
  25: "News & Politics",
  26: "Howto & Style",
  27: "Education",
  28: "Science & Technology",
  29: "Nonprofits & Activism",
};

export type Competitor = { name: string; handle: string; note: string };

export type Channel = {
  id: string;
  slug: string;
  name: string;
  handle: string;
  youtube_channel_id: string | null;
  language: "en-US" | "ta";
  made_for_kids: boolean;
  altered_content: "yes" | "if_ai_narration";
  default_look: Look;
  script_rules: string;
  title_pattern: string;
  title_max_chars: number;
  title_must_include: string[];
  chapter_rules: string;
  min_length_seconds: number;
  target_min_seconds: number;
  target_max_seconds: number;
  min_words: number | null;
  words_per_minute: number;
  brand_terms: string[];
  default_voice_id: string | null;
  default_voice_note: string;
  voice_usually_uploaded: boolean;
  category_id: number;
  schedule_time_ist: string;
  default_tags: string[];
  description_footer: string;
  competitors: Competitor[];
  notes: string;
  sort: number;
  updated_at: string;
  updated_by: string | null;
};

export const CHANNEL_COLUMNS =
  "id, slug, name, handle, youtube_channel_id, language, made_for_kids, altered_content, default_look, script_rules, title_pattern, title_max_chars, title_must_include, chapter_rules, min_length_seconds, target_min_seconds, target_max_seconds, min_words, words_per_minute, brand_terms, default_voice_id, default_voice_note, voice_usually_uploaded, category_id, schedule_time_ist, default_tags, description_footer, competitors, notes, sort, updated_at, updated_by";

/** Colour for the placeholder thumbnail and the channel chip. */
export const CHANNEL_COLORS: Record<string, string> = {
  "handset-graveyard": "#D03F2D",
  "prompt-to-frame": "#4f46e5",
  "the-vanishing-road": "#b45309",
  "golden-pharma": "#ca8a04",
  "computer-world": "#285CA0",
};

export function channelColor(slug: string): string {
  return CHANNEL_COLORS[slug] ?? "#71717a";
}

export function channelInitials(name: string): string {
  const words = name.replace(/^the\s+/i, "").split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

const list = (max: number, each = 60) => z.array(z.string().trim().min(1).max(each)).max(max);
const seconds = z.number().int().min(0).max(4 * 3600);

/** What the owner may change on a channel profile. Slug, language and upload rules from CLAUDE.md rule 10 stay editable only within their allowed values. */
const channelBase = z.object({
    name: z.string().trim().min(1, "Type the channel name.").max(80),
    handle: z.string().trim().max(60),
    youtube_channel_id: z
      .string()
      .trim()
      .max(40)
      .refine((v) => v === "" || /^UC[A-Za-z0-9_-]{22}$/.test(v), "A YouTube channel ID starts with UC and has 24 characters.")
      .transform((v) => (v === "" ? null : v)),
    language: z.enum(["en-US", "ta"]),
    made_for_kids: z.boolean(),
    altered_content: z.enum(["yes", "if_ai_narration"]),
    default_look: z.enum(LOOKS),
    script_rules: z.string().max(10_000),
    title_pattern: z.string().trim().max(200),
    title_max_chars: z.number().int().min(10, "Use 10 to 100 characters.").max(100, "YouTube allows at most 100 characters."),
    title_must_include: list(10),
    chapter_rules: z.string().max(4_000),
    min_length_seconds: seconds,
    target_min_seconds: seconds,
    target_max_seconds: seconds,
    min_words: z.number().int().min(0).max(100_000).nullable(),
    words_per_minute: z.number().int().min(60, "Use 60 to 400 words a minute.").max(400, "Use 60 to 400 words a minute."),
    brand_terms: list(100),
    default_voice_id: z
      .string()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "Pick a voice from the list.")
      .nullable()
      .optional(),
    default_voice_note: z.string().trim().max(200),
    voice_usually_uploaded: z.boolean(),
    category_id: z.number().int().min(1).max(44),
    schedule_time_ist: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time."),
    default_tags: list(30, 100),
    description_footer: z.string().max(5_000),
    competitors: z
      .array(z.object({ name: z.string().trim().min(1).max(80), handle: z.string().trim().max(60), note: z.string().trim().max(300) }))
      .max(30),
    notes: z.string().max(20_000),
});

export const channelFormSchema = channelBase.refine((v) => v.target_max_seconds >= v.target_min_seconds, {
    message: "The longest target must be at least the shortest.",
    path: ["target_max_seconds"],
  });

export type ChannelForm = z.input<typeof channelFormSchema>;
export type ChannelUpdate = z.output<typeof channelFormSchema>;

/** Turns a stored channel into form values. */
export function channelToForm(c: Channel): ChannelForm {
  return {
    name: c.name,
    handle: c.handle,
    youtube_channel_id: c.youtube_channel_id ?? "",
    language: c.language,
    made_for_kids: c.made_for_kids,
    altered_content: c.altered_content,
    default_look: c.default_look,
    script_rules: c.script_rules,
    title_pattern: c.title_pattern,
    title_max_chars: c.title_max_chars,
    title_must_include: c.title_must_include ?? [],
    chapter_rules: c.chapter_rules,
    min_length_seconds: c.min_length_seconds,
    target_min_seconds: c.target_min_seconds,
    target_max_seconds: c.target_max_seconds,
    min_words: c.min_words,
    words_per_minute: c.words_per_minute,
    brand_terms: c.brand_terms ?? [],
    default_voice_id: c.default_voice_id ?? null,
    default_voice_note: c.default_voice_note,
    voice_usually_uploaded: c.voice_usually_uploaded,
    category_id: c.category_id,
    schedule_time_ist: (c.schedule_time_ist ?? "00:00").slice(0, 5),
    default_tags: c.default_tags ?? [],
    description_footer: c.description_footer,
    competitors: Array.isArray(c.competitors) ? c.competitors : [],
    notes: c.notes,
  };
}

/** Picks the editable fields out of the stored starting values (the `seed` column) for Reset. */
export function seedToUpdate(seed: Record<string, unknown>): Partial<ChannelUpdate> {
  const keys = Object.keys(channelBase.shape) as (keyof ChannelUpdate)[];
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in seed) out[k] = seed[k];
  if (typeof out.schedule_time_ist === "string") out.schedule_time_ist = (out.schedule_time_ist as string).slice(0, 5);
  return out as Partial<ChannelUpdate>;
}

/** "12:00 AM IST" from a stored "00:00:00" time. */
export function formatScheduleTime(t: string): string {
  const [hRaw, mRaw] = t.split(":");
  const h = Number(hRaw ?? 0);
  const m = Number(mRaw ?? 0);
  const period = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period} IST`;
}
