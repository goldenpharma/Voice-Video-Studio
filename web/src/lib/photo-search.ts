import "server-only";
import {
  USER_AGENT,
  busyLine,
  fewerWordsLine,
  nothingFound,
  parseFor,
  queryVariants,
  searchUrl,
  serviceDown,
  wikimediaProblem,
  type PhotoSource,
  type SearchOutcome,
} from "@/lib/photo-search-core";

/**
 * Photo search on Vercel: light GETs (conventions C6 allows short metadata calls here).
 * Neither source needs a key. A User-Agent with the project's public address (Wikimedia policy), no personal details, is sent.
 * When the words find nothing, up to three shorter versions are tried (Commons needs every word to match).
 * A Wikimedia "too busy" answer is tried once more after a short wait and is never reported as "nothing found".
 */

export const SEARCH_TIMEOUT_MS = 8_000;
export const BUSY_WAIT_MS = 1_500;

export type SearchAnswer = ({ ok: true; empty: string | null; note?: string | null } & SearchOutcome) | { ok: false; error: string };

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
type Waiter = (ms: number) => Promise<void>;

const sleep: Waiter = (ms) => new Promise((r) => setTimeout(r, ms));

async function once(source: PhotoSource, q: string, fetcher: Fetcher, wait: Waiter): Promise<{ ok: true; out: SearchOutcome } | { ok: false; error: string }> {
  for (let attempt = 1; attempt <= 2; attempt++) {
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
    const problem = source === "wikimedia" ? wikimediaProblem(json) : null;
    if (!problem) return { ok: true, out: parseFor(source, json) };
    if (attempt === 2) return { ok: false, error: busyLine(problem) };
    await wait(BUSY_WAIT_MS);
  }
  return { ok: false, error: serviceDown(source) };
}

export async function searchPhotos(source: PhotoSource, words: string, fetcher: Fetcher = fetch, wait: Waiter = sleep): Promise<SearchAnswer> {
  const q = words.replace(/\s+/g, " ").trim();
  if (q.length < 2) return { ok: false, error: "Type at least two letters to search." };
  const variants = queryVariants(q);
  let first: SearchOutcome | null = null;
  for (const [i, v] of variants.entries()) {
    const r = await once(source, v, fetcher, wait);
    if (!r.ok) {
      if (i === 0) return r;
      break;
    }
    if (i === 0) first = r.out;
    const hidden = r.out.hiddenLicence + r.out.hiddenPeople;
    if (r.out.results.length > 0) return { ok: true, empty: null, note: i > 0 ? fewerWordsLine(q, v) : null, ...r.out };
    // Results that were all hidden (licence or a named person) still answer the question: do not widen the search.
    if (hidden > 0) return { ok: true, empty: nothingFound(q), note: null, ...r.out };
  }
  return { ok: true, empty: nothingFound(q), note: null, ...(first ?? { results: [], hiddenLicence: 0, hiddenPeople: 0 }) };
}
