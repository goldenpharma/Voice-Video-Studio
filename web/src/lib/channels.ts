import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { CHANNEL_COLUMNS, seedToUpdate, type Channel, type ChannelUpdate } from "@/lib/channels-core";
import { readCompetitorRules, type CompetitorRules } from "@/lib/youtube-core";

export async function listChannels(): Promise<Channel[]> {
  const { data, error } = await studioDb().from("channels").select(CHANNEL_COLUMNS).order("sort");
  if (error) throw new Error("Could not read channels");
  return (data ?? []) as Channel[];
}

export async function getChannelBySlug(slug: string): Promise<Channel | null> {
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) return null;
  const { data, error } = await studioDb().from("channels").select(CHANNEL_COLUMNS).eq("slug", slug).maybeSingle();
  if (error) throw new Error("Could not read the channel");
  return (data as Channel | null) ?? null;
}

export async function getChannelById(id: string): Promise<Channel | null> {
  const { data, error } = await studioDb().from("channels").select(CHANNEL_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the channel");
  return (data as Channel | null) ?? null;
}

export async function updateChannel(slug: string, values: Partial<ChannelUpdate>, memberId: string): Promise<boolean> {
  const { data, error } = await studioDb()
    .from("channels")
    .update({ ...values, updated_at: new Date().toISOString(), updated_by: memberId })
    .eq("slug", slug)
    .select("id");
  if (error) throw new Error("Could not save the channel");
  return Array.isArray(data) && data.length > 0;
}

/** Puts back the starting values stored in the `seed` column. False when there is nothing to reset to. */
export async function resetChannel(slug: string, memberId: string): Promise<boolean> {
  const { data, error } = await studioDb().from("channels").select("seed").eq("slug", slug).maybeSingle();
  if (error) throw new Error("Could not read the channel");
  const seed = (data as { seed: Record<string, unknown> | null } | null)?.seed;
  if (!seed) return false;
  return updateChannel(slug, seedToUpdate(seed), memberId);
}

/** Research → the owner's competitor picking rules for this channel (Phase 6). */
export async function getCompetitorRules(slug: string): Promise<CompetitorRules | null> {
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) return null;
  const { data, error } = await studioDb().from("channels").select("competitor_rules").eq("slug", slug).maybeSingle();
  if (error) throw new Error("Could not read the competitor rules");
  return data ? readCompetitorRules((data as { competitor_rules?: unknown }).competitor_rules) : null;
}

export async function saveCompetitorRules(slug: string, rules: CompetitorRules, memberId: string): Promise<boolean> {
  const { data, error } = await studioDb()
    .from("channels")
    .update({ competitor_rules: rules, updated_at: new Date().toISOString(), updated_by: memberId })
    .eq("slug", slug)
    .select("id");
  if (error) throw new Error("Could not save the competitor rules");
  return Array.isArray(data) && data.length > 0;
}
