import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

export * from "./scripts";
export * from "./plans";

/** Bundled files (made once by scripts/make-selftest-fixtures.py; traced into the server build by next.config). */
export const FIXTURE_FILES = {
  photos: ["photo-1.jpg", "photo-2.jpg"],
  thumbs: { A: "thumb-A.png", B: "thumb-B.png", C: "thumb-C.png" },
  recordings: { A: "side-a.mp4", B: "side-b.mp4" },
} as const;

export const FIXTURE_DIR = path.join(process.cwd(), "src/lib/selftest/fixtures/files");

export async function readFixtureFile(name: string): Promise<Buffer> {
  if (!/^[a-z0-9-]+\.(jpg|png|mp4)$/i.test(name)) throw new Error("not a fixture file");
  return readFile(path.join(FIXTURE_DIR, name));
}
