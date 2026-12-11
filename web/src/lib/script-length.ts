/**
 * How long a script will take to read (11/12/2026). English is counted in words at the channel's speed (Caspian
 * ≈179 a minute). Tamil words are long and few, so a Tamil script is counted in characters: a real Sarvam take read
 * 1,500 characters in 1:40.7, about 900 a minute. A script is treated as Tamil when most of its letters are Tamil.
 */
export const TAMIL_CHARS_PER_MINUTE = 900;

const LETTER = /\p{L}/gu;
const TAMIL = /[஀-௿]/gu;

export function isMostlyTamil(text: string): boolean {
  const letters = (text.match(LETTER) ?? []).length;
  if (!letters) return false;
  return (text.match(TAMIL) ?? []).length / letters >= 0.5;
}

export type SpokenLength = { words: number; chars: number; seconds: number; tamil: boolean; rateLine: string };

export function spokenLength(text: string, wpm: number): SpokenLength {
  const trimmed = text.trim();
  const chars = trimmed.length;
  const words = trimmed.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  if (isMostlyTamil(trimmed)) {
    return { words, chars, seconds: Math.round((chars / TAMIL_CHARS_PER_MINUTE) * 60), tamil: true, rateLine: `at about ${TAMIL_CHARS_PER_MINUTE} Tamil characters a minute` };
  }
  return { words, chars, seconds: wpm > 0 && words > 0 ? Math.round((words / wpm) * 60) : 0, tamil: false, rateLine: `at ${wpm} words a minute` };
}
