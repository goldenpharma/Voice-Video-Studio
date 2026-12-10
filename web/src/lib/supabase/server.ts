import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { NotConfiguredError, publicSupabaseEnv } from "@/lib/env";

/** Cookie-based client for the signed-in person's auth session (server components, actions, routes). */
export async function createSessionClient() {
  const env = publicSupabaseEnv();
  if (!env) throw new NotConfiguredError("Supabase");
  const cookieStore = await cookies();
  return createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(toSet) {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a server component: cookies are read-only there. Middleware refreshes them.
        }
      },
    },
  });
}
