/**
 * English word check for on-screen spelling (11/12/2026). Uses the Hunspell en_US dictionary (dictionary-en,
 * bundled as src/lib/shared/en-dictionary.json, rebuilt by scripts/make-en-dictionary.mjs). Loaded once and
 * lazily, so the editor only downloads it when a spelling check runs. Works in the browser and on the server.
 */
import nspell from "nspell";

export type WordCheck = (word: string) => boolean;

let ready: WordCheck | null = null;
let pending: Promise<WordCheck> | null = null;

/** The word check if it has loaded already, else null. */
export function currentSpeller(): WordCheck | null {
  return ready;
}

/** Loads the dictionary (once) and gives the word check. */
export function loadSpeller(): Promise<WordCheck> {
  if (ready) return Promise.resolve(ready);
  pending ??= import("@/lib/shared/en-dictionary.json").then((m) => {
    const d = (m as { default?: { aff: string; dic: string } }).default ?? (m as unknown as { aff: string; dic: string });
    const sp = nspell(d.aff, d.dic);
    ready = (w: string) => sp.correct(w) || sp.correct(w.toLowerCase());
    return ready;
  });
  return pending;
}
