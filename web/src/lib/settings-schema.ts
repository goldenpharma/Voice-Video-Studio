import { z } from "zod";

/** Studio settings (rows in studio.settings). Shared by server code and forms. */
export const settingsSchema = z.object({
  budget_cap_inr: z.number().min(0).max(10_00_000),
  budget_warn_percent: z.number().int().min(1).max(100),
  usd_inr_rate: z.number().min(1).max(1000),
  claude_cap_usd: z.number().min(0).max(100_000),
  ai_clips_per_video: z.number().int().min(0).max(20),
  working_files_keep_hours: z.union([z.literal(24), z.literal(72), z.literal(168)]),
  audit_approved: z.boolean(),
  confirm_cost_over_inr: z.number().min(0).max(1_00_000),
});

export type StudioSettings = z.infer<typeof settingsSchema>;
export type SettingKey = keyof StudioSettings;

export const DEFAULT_SETTINGS: StudioSettings = {
  budget_cap_inr: 1000,
  budget_warn_percent: 80,
  usd_inr_rate: 95,
  claude_cap_usd: 100,
  ai_clips_per_video: 1,
  working_files_keep_hours: 24,
  audit_approved: false,
  confirm_cost_over_inr: 50,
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
