#!/usr/bin/env node
/**
 * Build check (Phase 17, rule 4): every startJob call for a job type marked `paid` in web/src/lib/job-types.ts must
 * carry a `spend` block, so the money is reserved and the monthly cap checked before anything runs.
 * A call whose type is not a plain string must carry `spend` too, unless it is listed in ALLOWED with the reason.
 * Usage: node scripts/check-paid-jobs.mjs   (exit 1 and a list of problems when something is wrong)
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "web/src");

/** Calls whose type is chosen at run time and that may have no spend, with why. */
export const ALLOWED = {
  "app/api/jobs/route.ts": "browser starts: only browserStartable types, and no paid type is browserStartable (tests/paid-guard.test.ts)",
};

/** Job types marked paid in job-types.ts. */
export function paidTypes(jobTypesSource) {
  const out = new Map();
  const re = /^ {2}"([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)": \{\n((?: {4}.*\n)+?) {2}\},?/gm;
  for (const m of jobTypesSource.matchAll(re)) {
    const p = m[2].match(/^ {4}paid: "(always|by_provider)",/m);
    if (p) out.set(m[1], p[1]);
  }
  return out;
}

/** The text of the object passed to each startJob( call: from "{" to its matching "}". */
export function startJobCalls(source) {
  const calls = [];
  const re = /\bstartJob\(\s*\{/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    const start = i;
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    const line = source.slice(0, m.index).split("\n").length;
    calls.push({ line, body: source.slice(start, i + 1) });
  }
  return calls;
}

/** Top-level property names of an object literal's text (nested objects skipped). */
function topKeys(body) {
  const keys = new Set();
  let depth = 0;
  let token = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "{" || c === "(" || c === "[") depth++;
    if (c === "}" || c === ")" || c === "]") depth--;
    if (depth === 1 && (c === "," || c === "{" || c === "\n")) {
      token = "";
      continue;
    }
    if (depth === 1) token += c;
    const k = token.trim().match(/^\.{0,3}([A-Za-z_$][\w$]*)\s*(:|$)/);
    if (depth === 1 && k && (c === ":" || body[i + 1] === "," || body[i + 1] === "\n" || body[i + 1] === "}")) keys.add(k[1]);
  }
  return keys;
}

export function findViolations(files, paid) {
  const problems = [];
  for (const { rel, source } of files) {
    for (const call of startJobCalls(source)) {
      const keys = topKeys(call.body);
      const spread = /^\s*\{\s*\.\.\./.test(call.body);
      const hasSpend = keys.has("spend") || spread;
      const expr = (call.body.match(/\btype:\s*([^,\n]+)/) ?? [])[1] ?? "";
      // A plain string, or a choice between plain strings (kind === "sample" ? "render.sample" : "render.full").
      const literals = [...expr.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      const onlyLiterals = literals.length > 0 && /^[\s\w.$=!<>&|?:()"-]*$/.test(expr) && (literals.length === 1 ? /^"[^"]+"$/.test(expr.trim()) : expr.includes("?"));
      const types = onlyLiterals ? literals.filter((t) => /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(t)) : [];
      if (types.length) {
        for (const t of types) if (paid.has(t) && !hasSpend) problems.push(`${rel}:${call.line} starts the paid job "${t}" without a spend block`);
      } else if (!hasSpend && !ALLOWED[rel]) {
        problems.push(`${rel}:${call.line} starts a job whose type is chosen at run time without a spend block (add spend, or list it in ALLOWED with the reason)`);
      }
    }
  }
  return problems;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

export function checkRepo() {
  const paid = paidTypes(readFileSync(path.join(SRC, "lib/job-types.ts"), "utf8"));
  const files = walk(SRC)
    .filter((p) => !p.endsWith(path.join("lib", "jobs.ts")))
    .map((p) => ({ rel: path.relative(SRC, p).split(path.sep).join("/"), source: readFileSync(p, "utf8") }));
  return { paid, problems: findViolations(files, paid) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { paid, problems } = checkRepo();
  if (paid.size === 0) {
    console.error("check-paid-jobs: no paid job types found in job-types.ts — the check cannot run.");
    process.exit(1);
  }
  if (problems.length) {
    console.error(`check-paid-jobs: ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`check-paid-jobs: OK (${paid.size} paid job types; every start reserves money first).`);
}
