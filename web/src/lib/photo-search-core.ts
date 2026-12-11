/**
 * Free photo search (Phase 8): turns Wikimedia Commons and Openverse answers into result cards. Pure (safe for
 * tests and the browser). The worker's auto-pick mirrors these rules in worker/studio_worker/assets/search.py;
 * both are checked against the recorded answers in shared/photo-search/.
 *
 * - Only licences that allow reuse in monetised videos are kept: public domain, CC0, CC BY, CC BY-SA (A8.2).
 *   Non-commercial, no-derivatives, GFDL-only and fair-use files are hidden and counted.
 * - Commons files categorised as a portrait of a named person are hidden and counted (A8.3). Nothing else about
 *   people, faces or animals is filtered (rule 1 was removed by the owner).
 * - Results narrower than 1,200 px stay in the list but are greyed "Too small" (A8.5).
 */

export type PhotoSource = "wikimedia" | "openverse";
export type LicenceKey = "pd" | "cc0" | "by" | "by-sa";

export const PHOTO_SOURCES: { id: PhotoSource; label: string }[] = [
  { id: "wikimedia", label: "Wikimedia Commons" },
  { id: "openverse", label: "Openverse" },
];
export const SOURCE_NAMES: Record<PhotoSource, string> = { wikimedia: "Wikimedia Commons", openverse: "Openverse" };

export const MIN_RESULT_WIDTH = 1200;
export const RESULTS_WANTED = 30;
export const USER_AGENT = "DhamakaStudio/1.0 (https://github.com/goldenpharma/Voice-Video-Studio)";

export type PhotoResult = {
  id: string;
  source: PhotoSource;
  title: string;
  fileUrl: string;
  pageUrl: string;
  thumbUrl: string;
  width: number | null;
  height: number | null;
  mime: string;
  licence: string;
  licenceKey: LicenceKey;
  licenceUrl: string | null;
  author: string;
  creditLine: string;
  description: string;
  tooSmall: boolean;
};

export type SearchOutcome = { results: PhotoResult[]; hiddenLicence: number; hiddenPeople: number };

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', "#39": "'", apos: "'", nbsp: " ", lt: "<", gt: ">" };

/** Removes HTML tags and the common entities, and squeezes spaces (Commons "Artist" is HTML). */
export function stripHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|quot|#39|apos|nbsp|lt|gt);/g, (_, e: string) => ENTITIES[e] ?? "")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/\s+/g, " ")
    .trim();
}

/** Licence check shared by both sources. Returns null when the licence does not allow this use. */
export function licenceOf(shortName: string, code = "", nonFree = false): { key: LicenceKey; label: string } | null {
  const s = `${shortName} ${code}`.toLowerCase();
  if (nonFree || /fair use|non-free|nonfree/.test(s)) return null;
  if (/(^|[\s-])nc([\s-]|$)|noncommercial|non-commercial/.test(s)) return null;
  if (/(^|[\s-])nd([\s-]|$)|noderiv|no-deriv/.test(s)) return null;
  const version = s.match(/(\d+(?:\.\d+)?)/)?.[1];
  if (/cc0|cc-zero|publicdomain\/zero/.test(s)) return { key: "cc0", label: "CC0" };
  if (/public domain|(^|\s)pd($|[\s-])|(^|\s)pdm($|\s)/.test(s)) return { key: "pd", label: "Public domain" };
  if (/by-sa|by sa/.test(s)) return { key: "by-sa", label: version ? `CC BY-SA ${version}` : "CC BY-SA" };
  if (/(^|\s)(cc[- ])?by($|[\s-])/.test(s)) return { key: "by", label: version ? `CC BY ${version}` : "CC BY" };
  return null;
}

/** True for Commons files marked as a portrait of a named person (categories or description). */
export function isNamedPersonPortrait(categories: string, description: string): boolean {
  const cats = categories.split("|").map((c) => c.trim().toLowerCase());
  if (cats.some((c) => c.includes("births") || c.includes("deaths") || c.startsWith("portraits of") || c.includes("people by name"))) return true;
  return /\bportrait of\b/i.test(description);
}

/** "commons.wikimedia.org/wiki/File:X.jpg" — the page address without https:// for the credit line. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/^\/\//, "");
}

export function creditLine(title: string, author: string, licence: string, pageUrl: string, sourceName: string): string {
  const who = author ? `photo by ${author}` : `photo from ${sourceName}`;
  return [`${title} — ${who}`, licence, pageUrl ? shortUrl(pageUrl) : ""].filter(Boolean).join(", ").slice(0, 500);
}

function fileTitle(raw: string): string {
  return raw
    .replace(/^File:/i, "")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/_/g, " ")
    .trim();
}

function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

const BITMAP = /^image\/(jpeg|png|webp|tiff)$/;

type WikiMeta = Record<string, { value?: unknown } | undefined>;
type WikiPage = { pageid?: number; title?: string; index?: number; imageinfo?: Record<string, unknown>[] };

/** Wikimedia Commons `action=query&generator=search&prop=imageinfo` answer → result cards. */
export function parseWikimedia(json: unknown): SearchOutcome {
  const pages = ((json as { query?: { pages?: Record<string, WikiPage> } })?.query?.pages ?? {}) as Record<string, WikiPage>;
  const list = Object.values(pages).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const out: SearchOutcome = { results: [], hiddenLicence: 0, hiddenPeople: 0 };
  for (const p of list) {
    const info = p.imageinfo?.[0];
    if (!info) continue;
    const mime = String(info.mime ?? "");
    if (!BITMAP.test(mime)) continue;
    const meta = (info.extmetadata ?? {}) as WikiMeta;
    const m = (k: string) => stripHtml(meta[k]?.value);
    const description = m("ImageDescription");
    if (isNamedPersonPortrait(m("Categories"), description)) {
      out.hiddenPeople++;
      continue;
    }
    const lic = licenceOf(m("LicenseShortName"), m("License"), m("NonFree") === "true");
    if (!lic) {
      out.hiddenLicence++;
      continue;
    }
    const title = (m("ObjectName") || fileTitle(String(p.title ?? ""))).slice(0, 300);
    const author = m("Artist").slice(0, 300);
    const pageUrl = String(info.descriptionurl ?? "");
    const width = num(info.width);
    out.results.push({
      id: `wikimedia:${p.pageid ?? title}`,
      source: "wikimedia",
      title,
      fileUrl: String(info.url ?? ""),
      pageUrl,
      thumbUrl: String(info.thumburl ?? info.url ?? ""),
      width,
      height: num(info.height),
      mime,
      licence: lic.label,
      licenceKey: lic.key,
      licenceUrl: m("LicenseUrl") || null,
      author,
      creditLine: creditLine(title, author, lic.label, pageUrl, SOURCE_NAMES.wikimedia),
      description: description.slice(0, 300),
      tooSmall: width !== null && width < MIN_RESULT_WIDTH,
    });
  }
  return out;
}

type OpenverseItem = Record<string, unknown>;

/** Openverse `/v1/images/` answer → result cards. */
export function parseOpenverse(json: unknown): SearchOutcome {
  const items = ((json as { results?: OpenverseItem[] })?.results ?? []) as OpenverseItem[];
  const out: SearchOutcome = { results: [], hiddenLicence: 0, hiddenPeople: 0 };
  for (const it of items) {
    const ft = String(it.filetype ?? "").toLowerCase();
    if (ft && !["jpg", "jpeg", "png", "webp", "tif", "tiff"].includes(ft)) continue;
    const code = String(it.license ?? "").toLowerCase();
    const version = String(it.license_version ?? "");
    const lic = licenceOf(code === "pdm" ? "public domain" : `cc ${code} ${version}`, "");
    if (!lic) {
      out.hiddenLicence++;
      continue;
    }
    const title = (stripHtml(it.title) || "Untitled photo").slice(0, 300);
    const author = stripHtml(it.creator).slice(0, 300);
    const pageUrl = String(it.foreign_landing_url ?? "");
    const width = num(it.width);
    out.results.push({
      id: `openverse:${String(it.id ?? title)}`,
      source: "openverse",
      title,
      fileUrl: String(it.url ?? ""),
      pageUrl,
      thumbUrl: String(it.thumbnail ?? it.url ?? ""),
      width,
      height: num(it.height),
      mime: ft === "png" ? "image/png" : ft === "webp" ? "image/webp" : "image/jpeg",
      licence: lic.label,
      licenceKey: lic.key,
      licenceUrl: it.license_url ? String(it.license_url) : null,
      author,
      creditLine: creditLine(title, author, lic.label, pageUrl, SOURCE_NAMES.openverse),
      description: "",
      tooSmall: width !== null && width < MIN_RESULT_WIDTH,
    });
  }
  return out;
}

/** The request each source gets (GET, no key needed). */
export function searchUrl(source: PhotoSource, words: string): string {
  const q = words.trim().slice(0, 120);
  if (source === "wikimedia") {
    const p = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "1",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: `${q} filetype:bitmap`,
      gsrlimit: String(RESULTS_WANTED),
      prop: "imageinfo",
      iiprop: "url|size|mime|extmetadata",
      iiurlwidth: "440",
      origin: "*",
    });
    return `https://commons.wikimedia.org/w/api.php?${p.toString()}`;
  }
  const p = new URLSearchParams({ q, license_type: "commercial", page_size: String(RESULTS_WANTED) });
  return `https://api.openverse.org/v1/images/?${p.toString()}`;
}

export function parseFor(source: PhotoSource, json: unknown): SearchOutcome {
  return source === "wikimedia" ? parseWikimedia(json) : parseOpenverse(json);
}

/** Plain lines under the results grid. */
export function hiddenLines(o: Pick<SearchOutcome, "hiddenLicence" | "hiddenPeople">): string[] {
  const out: string[] = [];
  if (o.hiddenLicence > 0) out.push(`${o.hiddenLicence} result${o.hiddenLicence === 1 ? "" : "s"} hidden (licence does not allow this use)`);
  if (o.hiddenPeople > 0) out.push("Photos of named people are not sourced by the app — the owner can upload them.");
  return out;
}

export function nothingFound(words: string): string {
  return `Nothing found for '${words.trim()}'. Try fewer words, or upload a photo.`;
}

export function serviceDown(source: PhotoSource): string {
  return `${source === "wikimedia" ? "Wikimedia" : "Openverse"} did not answer. Try again, or upload a photo.`;
}
