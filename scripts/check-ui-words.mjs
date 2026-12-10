#!/usr/bin/env node
/**
 * Build check (Phase 17, design system): words a person should never read in the app. Searches user-facing strings in
 * web/src — JSX text, user-facing attributes (title, label, placeholder, aria-label, alt …) and the values of
 * user-facing fields in code (error, message, line, reason, fix, summary, label, title, hint) — for:
 * internal job type names (from lib/job-types.ts, e.g. "voice.generate"), "JSON", "null", "undefined", "stack trace".
 * Usage: node scripts/check-ui-words.mjs   (exit 1 with the places; writes the result to the build record)
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { ROOT, isMain, writeRecord } from "./build-record.mjs";

const SRC = path.join(ROOT, "web/src");
const FIELDS = "error|message|line|reason|fix|summary|label|title|hint|placeholder|description|what|tip";
const ATTRS = "title|label|line|reason|fix|placeholder|aria-label|alt|summary|message|hint|description";

export function jobTypeNames(jobTypesSource) {
  return [...jobTypesSource.matchAll(/^ {2}"([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)": \{/gm)].map((m) => m[1]);
}

/** User-facing strings in one source file. */
export function userStrings(src, tsx) {
  const out = [];
  const add = (s) => {
    const t = s.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]/.test(t)) out.push(t);
  };
  if (tsx) {
    // JSX text: between a tag's ">" and the next "<"; code that only looks like it (arrows, comparisons) is left out.
    for (const m of src.matchAll(/(?<![=\-])>([^<>{}]*[A-Za-z][^<>{}]*)</g)) if (!/;|===|!==|&&|\|\||=>|\?\?|\) :| = |^\s*\(|\?[^:]*\s:\s/.test(m[1])) add(m[1]);
    for (const m of src.matchAll(new RegExp(`\\s(?:${ATTRS})="([^"]+)"`, "g"))) add(m[1]);
  }
  for (const m of src.matchAll(new RegExp(`\\b(?:${FIELDS})\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "g"))) add(m[1]);
  for (const m of src.matchAll(new RegExp(`\\b(?:${FIELDS})\\s*:\\s*\`([^\`]*)\``, "g"))) add(m[1].replace(/\$\{[^}]*\}/g, "…"));
  return out;
}

export function badWords(text, jobTypes) {
  const out = [];
  if (/\bJSON\b/.test(text)) out.push("JSON");
  if (/\bnull\b/.test(text)) out.push("null");
  if (/\bundefined\b/.test(text)) out.push("undefined");
  if (/stack trace/i.test(text)) out.push("stack trace");
  for (const t of jobTypes) if (text.includes(t)) out.push(t);
  return out;
}

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) files.push(p);
  }
  return files;
}

export function scan() {
  const jobTypes = jobTypeNames(readFileSync(path.join(SRC, "lib/job-types.ts"), "utf8"));
  const problems = [];
  for (const f of walk(SRC)) {
    const src = readFileSync(f, "utf8");
    for (const s of userStrings(src, f.endsWith(".tsx"))) {
      const bad = badWords(s, jobTypes);
      if (bad.length) problems.push(`${path.relative(ROOT, f)}: "${s.slice(0, 80)}" (${bad.join(", ")})`);
    }
  }
  return { problems, jobTypes: jobTypes.length };
}

if (isMain(import.meta.url)) {
  const { problems, jobTypes } = scan();
  writeRecord({ uiWords: { ok: problems.length === 0 } });
  if (problems.length) {
    console.error("UI words check failed — these strings show internal words to people:");
    for (const p of problems) console.error("  " + p);
    process.exit(1);
  }
  console.log(`UI words check passed (${jobTypes} job type names and JSON/null/undefined/stack trace).`);
}
