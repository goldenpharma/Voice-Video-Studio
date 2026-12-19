/** File names for audio the owner downloads to use in another platform. Pure: no keys, no network. */

const EXTS = ["mp3", "wav", "m4a", "ogg", "webm"] as const;

/** The audio extension at the end of a storage path or file name (lower case), or the fallback. */
export function audioExt(path: string | null | undefined, fallback = "mp3"): string {
  const m = /\.([A-Za-z0-9]{2,5})$/.exec(String(path ?? ""));
  const ext = m?.[1]?.toLowerCase();
  return ext && (EXTS as readonly string[]).includes(ext) ? ext : fallback;
}

/** A safe download name: letters, digits, spaces and dashes only, at most 60 characters, plus the extension. */
export function downloadFileName(stem: string | null | undefined, ext: string): string {
  const withoutExt = String(stem ?? "").replace(/\.(mp3|wav|m4a|ogg|webm)$/i, "");
  const clean = withoutExt
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 _-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim()
    .replace(/ /g, "-");
  return `${clean || "voiceover"}.${ext}`;
}

/** The first few words of a script, for a take's download name. */
export function stemFromScript(script: string | null | undefined, words = 6): string {
  return String(script ?? "").split(/\s+/).filter(Boolean).slice(0, words).join(" ");
}
