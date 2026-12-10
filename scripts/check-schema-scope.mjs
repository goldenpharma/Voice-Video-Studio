#!/usr/bin/env node
/**
 * Build check (Phase 17, rule 7 and conventions C3): the studio only touches its own `studio` schema and its own
 * `studio-media` bucket.
 * - Migrations may name another schema only for: auth.users (read), storage.buckets (the one insert for studio-media),
 *   extensions.* and pg_catalog.* built-ins. `create schema` and `search_path` must name studio.
 * - Web and worker code may only pick schema "studio" (`.schema("…")`, `schema: "…"`, Accept-/Content-Profile headers)
 *   and bucket "studio-media" (`storage.from("…")`, `bucket = "…"`).
 * Usage: node scripts/check-schema-scope.mjs   (exit 1 with the list of problems; writes the result to the build record)
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { ROOT, isMain, writeRecord } from "./build-record.mjs";

const OTHER_SCHEMAS = ["public", "auth", "storage", "extensions", "pg_catalog", "information_schema", "cron", "vault", "net", "graphql", "graphql_public", "realtime", "supabase_functions", "supabase_migrations", "pgsodium", "pgbouncer"];
const ALLOWED_QUALIFIED = [/^auth\.users$/, /^storage\.buckets$/, /^extensions\.[a-z_0-9]+$/, /^pg_catalog\.[a-z_0-9]+$/];

function strip(sql) {
  return sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Problems in one migration's text. */
export function sqlProblems(sql, file = "migration") {
  const out = [];
  const body = strip(sql);
  const re = new RegExp(`\\b(${OTHER_SCHEMAS.join("|")})\\s*\\.\\s*"?([a-z_][a-z0-9_]*)"?`, "gi");
  for (const m of body.matchAll(re)) {
    const name = `${m[1].toLowerCase()}.${m[2].toLowerCase()}`;
    if (!ALLOWED_QUALIFIED.some((a) => a.test(name))) out.push(`${file}: names ${name}`);
  }
  for (const m of body.matchAll(/create\s+schema\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)/gi)) if (m[1].toLowerCase() !== "studio") out.push(`${file}: creates schema ${m[1]}`);
  for (const m of body.matchAll(/search_path\s*(?:=|to)\s*([^;\n]+)/gi)) {
    const names = m[1].split(",").map((s) => s.trim().replace(/['"]/g, "").toLowerCase()).filter(Boolean);
    if (names.some((n) => !["studio", "pg_catalog", "extensions", "pg_temp", "''", ""].includes(n))) out.push(`${file}: search_path ${m[1].trim()}`);
  }
  for (const m of body.matchAll(/storage\.buckets[\s\S]{0,200}?values\s*\(\s*'([^']+)'/gi)) if (m[1] !== "studio-media") out.push(`${file}: bucket ${m[1]}`);
  return out;
}

/** Problems in one code file (TypeScript or Python). */
export function codeProblems(src, file = "code") {
  const out = [];
  const pick = (re, ok, what) => {
    for (const m of src.matchAll(re)) if (!ok(m[1])) out.push(`${file}: ${what} "${m[1]}"`);
  };
  pick(/\.schema\(\s*["'`]([^"'`]+)["'`]/g, (s) => s === "studio", "schema");
  pick(/\bschema\s*:\s*["'`]([^"'`]+)["'`]/g, (s) => s === "studio", "schema");
  pick(/["'](?:Accept|Content)-Profile["']\s*[:,]\s*["']([^"']+)["']/g, (s) => s === "studio", "schema");
  pick(/storage\s*\.from\(\s*["'`]([^"'`]+)["'`]/g, (s) => s === "studio-media", "bucket");
  pick(/\b(?:bucket|BUCKET|bucket_id|bucketId)\s*[=:]\s*["'`]([^"'`]+)["'`]/g, (s) => s === "studio-media", "bucket");
  pick(/\/storage\/v1\/object\/(?:sign\/|public\/|upload\/sign\/)?([a-z0-9][a-z0-9_-]*)\//g, (s) => s === "studio-media" || s === "sign" || s === "public" || s === "upload", "bucket");
  return out;
}

function walk(dir, exts, skip = /node_modules|\.next|__pycache__|\.venv|\/tests?\//) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (skip.test(p + "/")) continue;
    const st = statSync(p);
    if (st.isDirectory()) files.push(...walk(p, exts, skip));
    else if (exts.some((e) => name.endsWith(e))) files.push(p);
  }
  return files;
}

export function scan() {
  const problems = [];
  for (const f of walk(path.join(ROOT, "supabase/migrations"), [".sql"])) problems.push(...sqlProblems(readFileSync(f, "utf8"), path.relative(ROOT, f)));
  for (const f of [...walk(path.join(ROOT, "web/src"), [".ts", ".tsx"]), ...walk(path.join(ROOT, "worker/studio_worker"), [".py"])]) problems.push(...codeProblems(readFileSync(f, "utf8"), path.relative(ROOT, f)));
  return problems;
}

if (isMain(import.meta.url)) {
  const problems = scan();
  writeRecord({ schemaScope: { ok: problems.length === 0, problems: problems.slice(0, 20) } });
  if (problems.length) {
    console.error("Schema/bucket check failed — the studio may only use schema `studio` and bucket `studio-media`:");
    for (const p of problems) console.error("  " + p);
    process.exit(1);
  }
  console.log("Schema/bucket check passed: only `studio` and `studio-media`.");
}
