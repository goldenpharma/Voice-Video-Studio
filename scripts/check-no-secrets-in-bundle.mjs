#!/usr/bin/env node
/**
 * Build check (Phase 17, rule 8): no key reaches the browser. Run after `next build`; searches every file the browser
 * downloads (web/.next/static) for:
 * - the names of server-only environment variables (anything in web/.env.example that is not NEXT_PUBLIC_*),
 * - the value of any of those variables that is set while building,
 * - a Supabase service-role key (a JWT whose payload says "service_role", or a new-style sb_secret_ key),
 * Usage: node scripts/check-no-secrets-in-bundle.mjs   (exit 1 with the findings; writes the result to the build record)
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { ROOT, isMain, writeRecord } from "./build-record.mjs";

const STATIC = path.join(ROOT, "web/.next/static");

export function serverEnvNames(example) {
  return [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]).filter((n) => !n.startsWith("NEXT_PUBLIC_"));
}

function decode(part) {
  try {
    return Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return "";
  }
}

/** Findings in one browser file's text. */
export function findings(text, { names, values }, file = "file") {
  const out = [];
  for (const n of names) if (new RegExp(`\\b${n}\\b`).test(text)) out.push(`${file}: names ${n}`);
  for (const [n, v] of values) if (v && v.length >= 12 && text.includes(v)) out.push(`${file}: holds the value of ${n}`);
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{10,}/g)) if (/"role"\s*:\s*"service_role"/.test(decode(m[1]))) out.push(`${file}: holds a service-role key`);
  if (/\bsb_secret_[A-Za-z0-9_-]{10,}/.test(text)) out.push(`${file}: holds a Supabase secret key`);
  return out;
}

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files.push(...walk(p));
    else if (/\.(js|css|json|html|txt|map)$/.test(name)) files.push(p);
  }
  return files;
}

export function scan() {
  if (!existsSync(STATIC)) return { problems: ["web/.next/static is missing — run the build first"], files: 0 };
  const names = serverEnvNames(readFileSync(path.join(ROOT, "web/.env.example"), "utf8"));
  const values = names.map((n) => [n, process.env[n]]);
  const files = walk(STATIC);
  const problems = files.flatMap((f) => findings(readFileSync(f, "utf8"), { names, values }, path.relative(ROOT, f)));
  return { problems, files: files.length };
}

if (isMain(import.meta.url)) {
  const { problems, files } = scan();
  writeRecord({ bundle: { ok: problems.length === 0 } });
  if (problems.length) {
    console.error("Key check failed — something secret is in the browser files:");
    for (const p of problems) console.error("  " + p);
    process.exit(1);
  }
  console.log(`Key check passed: ${files} browser files, no key names, values or service-role keys.`);
}
