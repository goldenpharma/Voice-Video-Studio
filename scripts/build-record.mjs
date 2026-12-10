/**
 * Shared by the build checks (Phase 17): each check writes its result into web/src/lib/selftest/build-checks.json, which
 * the Self-test page reads for its "Only the studio area is touched" and "Keys never appear in the page" lines.
 * The file is made fresh by every build and is not committed.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RECORD = path.join(ROOT, "web/src/lib/selftest/build-checks.json");

export function writeRecord(part) {
  let now = {};
  if (existsSync(RECORD)) {
    try {
      now = JSON.parse(readFileSync(RECORD, "utf8"));
    } catch {
      now = {};
    }
  }
  writeFileSync(RECORD, JSON.stringify({ ...now, ...part, at: new Date().toISOString() }, null, 2) + "\n");
}

export function isMain(metaUrl) {
  return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
}
