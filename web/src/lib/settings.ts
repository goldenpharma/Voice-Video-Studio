import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { mergeSettings, type StudioSettings, type SettingKey } from "@/lib/settings-schema";

export async function getSettings(): Promise<StudioSettings> {
  const { data, error } = await studioDb().from("settings").select("key, value");
  if (error) throw new Error("Could not read settings");
  return mergeSettings((data ?? []) as { key: string; value: unknown }[]);
}

export async function saveSettings(values: Partial<StudioSettings>, userId: string | null): Promise<void> {
  const rows = (Object.keys(values) as SettingKey[]).map((key) => ({
    key,
    value: values[key],
    updated_at: new Date().toISOString(),
    updated_by: userId,
  }));
  if (rows.length === 0) return;
  const { error } = await studioDb().from("settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error("Could not save settings");
}
