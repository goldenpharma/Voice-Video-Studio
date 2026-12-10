"use client";

import { createBrowserClient } from "@supabase/ssr";

/**
 * Browser client — used for auth only (session refresh). The browser never queries
 * studio tables; all data goes through server code (conventions C3).
 */
export function createBrowserAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createBrowserClient(url, anonKey).auth;
}
