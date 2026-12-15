import { z } from "zod";

/** Studio settings (rows in studio.settings). Shared by server code and forms. */
export const settingsSchema = z.object({
  budget_cap_inr: z.number().min(0).max(10_00_000),
  budget_warn_percent: z.number().int().min(1).max(100),
  usd_inr_rate: z.number().min(1).max(1000),
  claude_cap_usd: z.number().min(0).max(100_000),
  ai_clips_per_video: z.number().int().min(0).max(5),
  working_files_keep_hours: z.union([z.literal(24), z.literal(72), z.literal(168), z.literal(240)]),
  audit_approved: z.boolean(),
  // Phase 16 — who switched "Audit approved" and when (A16.7).
  audit_approved_by: z.string().uuid().nullable(),
  audit_approved_at: z.string().datetime({ offset: true }).nullable(),
  confirm_cost_over_inr: z.number().min(0).max(1_00_000),
  // Phase 6 — Claude model and prices (owner can change them; Assumed A6.1), and the YouTube quota counter.
  claude_model: z.string().trim().min(3).max(80).regex(/^[a-z0-9][a-z0-9.\-]*$/),
  claude_price_in_usd_per_mtok: z.number().min(0).max(1000),
  claude_price_out_usd_per_mtok: z.number().min(0).max(1000),
  claude_search_usd_per_1000: z.number().min(0).max(1000),
  youtube_quota_today: z.object({ day: z.string().max(10), used: z.number().int().min(0) }),
  // Phase 11 — AI pictures and clips on RunPod (A11.2, A11.3): paid clip attempts per video and the endpoint names.
  ai_clip_attempts_per_video: z.number().int().min(0).max(10),
  runpod_image_endpoint: z.string().trim().min(2).max(80).regex(/^[a-z0-9][a-z0-9._\-]*$/),
  runpod_t2v_endpoint: z.string().trim().min(2).max(80).regex(/^[a-z0-9][a-z0-9._\-]*$/),
  runpod_i2v_endpoint: z.string().trim().min(2).max(80).regex(/^[a-z0-9][a-z0-9._\-]*$/),
  // Phase 17 — Usage page: Modal's free credit, Supabase data-out warnings (A17.1, A17.2) and the Self-test switches.
  modal_free_credit_usd: z.number().min(0).max(10_000),
  egress_warn_gb: z.number().min(0).max(100_000),
  egress_stop_warn_gb: z.number().min(0).max(100_000),
  supabase_egress_quota_gb: z.number().min(1).max(100_000),
  selftest_pretend: z.boolean(),
  selftest_auto_approve: z.boolean(),
  // G3 (15/12/2026) — Gemini looks at each photo before "Find photos for all" picks it (Google key, paid per look).
  gemini_photo_check: z.boolean(),
  gemini_model: z.string().trim().min(3).max(80).regex(/^[a-z0-9][a-z0-9.\-]*$/),
  gemini_price_in_usd_per_mtok: z.number().min(0).max(1000),
  gemini_price_out_usd_per_mtok: z.number().min(0).max(1000),
  // Auto video G1 (15/12/2026) — most one video may spend on paid services + Claude together (₹).
  per_video_cap_inr: z.number().min(0).max(10_00_000),
});

export type StudioSettings = z.infer<typeof settingsSchema>;
export type SettingKey = keyof StudioSettings;

export const DEFAULT_SETTINGS: StudioSettings = {
  budget_cap_inr: 1000,
  budget_warn_percent: 80,
  usd_inr_rate: 95,
  claude_cap_usd: 100,
  ai_clips_per_video: 1,
  working_files_keep_hours: 240,
  audit_approved: false,
  audit_approved_by: null,
  audit_approved_at: null,
  confirm_cost_over_inr: 50,
  claude_model: "claude-sonnet-5-5",
  claude_price_in_usd_per_mtok: 2,
  claude_price_out_usd_per_mtok: 10,
  claude_search_usd_per_1000: 10,
  youtube_quota_today: { day: "", used: 0 },
  ai_clip_attempts_per_video: 3,
  runpod_image_endpoint: "black-forest-labs-flux-1-schnell",
  runpod_t2v_endpoint: "wan-2-2-t2v-720",
  runpod_i2v_endpoint: "wan-2-2-i2v-720",
  modal_free_credit_usd: 30,
  egress_warn_gb: 50,
  egress_stop_warn_gb: 150,
  supabase_egress_quota_gb: 250,
  selftest_pretend: true,
  selftest_auto_approve: true,
  gemini_photo_check: true,
  gemini_model: "gemini-2.5-flash",
  gemini_price_in_usd_per_mtok: 0.3,
  gemini_price_out_usd_per_mtok: 2.5,
  per_video_cap_inr: 500,
};

/** Merges stored rows over the defaults, ignoring unknown keys and bad values. */
export function mergeSettings(rows: { key: string; value: unknown }[]): StudioSettings {
  const out: StudioSettings = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (!(row.key in DEFAULT_SETTINGS)) continue;
    const key = row.key as SettingKey;
    const field = settingsSchema.shape[key];
    const parsed = field.safeParse(row.value);
    if (parsed.success) (out as Record<SettingKey, unknown>)[key] = parsed.data;
  }
  return out;
}
