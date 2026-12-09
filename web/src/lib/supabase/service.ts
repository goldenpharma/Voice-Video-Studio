import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NotConfiguredError, publicSupabaseEnv } from "@/lib/env";

/** The only storage bucket the studio may touch (CLAUDE.md rule 7). */
export const STUDIO_BUCKET = "studio-media";

export const STUDIO_TABLES = [
  "members",
  "settings",
  "secrets",
  "cost_ledger",
  "price_table",
  "media_files",
  "audit_log",
] as const;
export type StudioTable = (typeof STUDIO_TABLES)[number] | (string & { readonly __studioTable?: never });

const TABLE_NAME = /^[a-z_][a-z0-9_]*$/;

/** Refuses anything that could reach another schema ("public.x", "auth.users", quoted names...). */
export function assertStudioTable(name: string): string {
  if (!TABLE_NAME.test(name)) {
    throw new Error("Only plain studio table names are allowed");
  }
  return name;
}

export function assertStudioFunction(name: string): string {
  if (!TABLE_NAME.test(name)) throw new Error("Only plain studio function names are allowed");
  return name;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyStudioClient = SupabaseClient<any, any, any>;

let cached: AnyStudioClient | null = null;

function rawServiceClient(): AnyStudioClient {
  if (cached) return cached;
  const env = publicSupabaseEnv();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env || !serviceKey) throw new NotConfiguredError("Supabase");
  const client: AnyStudioClient = createClient(env.url, serviceKey, {
    db: { schema: "studio" },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  cached = client;
  return client;
}

export type StudioDb = ReturnType<typeof wrapStudioClient>;

/** Wraps a service-role client so table, function and bucket access stays inside the studio. */
export function wrapStudioClient(client: AnyStudioClient) {
  return {
    from(table: StudioTable) {
      return client.from(assertStudioTable(table));
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      return client.rpc(assertStudioFunction(fn), args);
    },
    /** Storage limited to the studio-media bucket. */
    bucket() {
      return client.storage.from(STUDIO_BUCKET);
    },
    /** Admin auth API (create login for a new member). Never used to change an existing login. */
    authAdmin() {
      return client.auth.admin;
    },
  };
}

/** Service-role client pinned to schema `studio`. Server only. */
export function studioDb(): StudioDb {
  return wrapStudioClient(rawServiceClient());
}
