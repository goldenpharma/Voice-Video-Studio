import "server-only";
import { USER_AGENT, nothingFound, parseFor, searchUrl, serviceDown, type PhotoSource, type SearchOutcome } from "@/lib/photo-search-core";

/**
 * Photo search on Vercel: one light GET per search (conventions C6 allows short metadata calls here).
 * Neither source needs a key. A User-Agent with the project's public address (Wikimedia policy), no personal details, is sent.
 */

export const SEARCH_TIMEOUT_MS = 8_000;

export type SearchAnswer = ({ ok: true; empty: string | null } & SearchOutcome) | { ok: false; error: string };

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export async function searchPhotos(source: PhotoSource, words: string, fetcher: Fetcher = fetch): Promise<SearchAnswer> {
  const q = words.replace(/\s+/g, " ").trim();
  if (q.length < 2) return { ok: false, error: "Type at least two letters to search." };
  let json: unknown;
  try {
    const res = await fetcher(searchUrl(source, q), {
      headers: { "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, error: serviceDown(source) };
    json = await res.json();
  } catch {
    return { ok: false, error: serviceDown(source) };
  }
  const out = parseFor(source, json);
  const empty = out.results.length === 0 ? nothingFound(q) : null;
  return { ok: true, empty, ...out };
}
