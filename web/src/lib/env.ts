/** Reads environment values. Never logs them. */

export function publicSupabaseEnv(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey || url.includes("your-project-ref")) return null;
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  return publicSupabaseEnv() !== null && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function appBaseUrl(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export class NotConfiguredError extends Error {
  constructor(what: string) {
    super(`${what} is not set up yet`);
    this.name = "NotConfiguredError";
  }
}
