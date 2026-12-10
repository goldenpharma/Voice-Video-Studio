// Phase 17 guard review: a paid worker job may only be started through startJob with a `spend` block.
// Used by scripts/check-paid-jobs.mjs (CI) and by web/tests/guard-review.test.ts.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/** Reads PAID_JOB_TYPES from web/src/lib/job-types.ts. */
export function paidTypesFrom(jobTypesSource) {
  const block = /PAID_JOB_TYPES[^=]*=\s*\{([\s\S]*?)\n\};/.exec(jobTypesSource);
  if (!block) throw new Error("PAID_JOB_TYPES not found in job-types.ts");
  const out = new Map();
  for (const m of block[1].matchAll(/"([a-z_.]+)":\s*"(always|by_provider)"/g)) out.set(m[1], m[2]);
  return out;
}

/** The argument text of a call starting at the "(" at `open`, by bracket matching (strings skipped). */
function callArgs(text, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return text.slice(open + 1);
}

const EXEMPT = "paid-jobs-ok:";

/**
 * Returns one line per problem:
 * - a startJob call for a paid type (or a type that is not a plain string) with no `spend`, or with `spend: null`;
 * - a job row inserted anywhere but web/src/lib/jobs.ts (jobs must go through startJob).
 * A call may be exempted with a `// paid-jobs-ok: <reason>` comment on one of the three lines before it.
 */
export function findPaidJobViolations(files, paidTypes) {
  const problems = [];
  for (const { path: file, text } of files) {
    const lines = text.split("\n");
    const lineOf = (idx) => text.slice(0, idx).split("\n").length;
    for (const m of text.matchAll(/\bstartJob\s*\(/g)) {
      const before = text.slice(Math.max(0, m.index - 30), m.index);
      if (/function\s+$/.test(before) || /\bexport\s+async\s+function\s+$/.test(before)) continue;
      const ln = lineOf(m.index);
      if (lines.slice(Math.max(0, ln - 4), ln - 1).some((l) => l.includes(EXEMPT))) continue;
      const args = callArgs(text, m.index + m[0].length - 1);
      // `type: "x"` or a choice of plain strings (`type: a ? "x" : "y"`); anything else counts as not fixed.
      const expr = /\btype:\s*([^,\n]+)/.exec(args)?.[1]?.trim() ?? "";
      const literals = [...expr.matchAll(/"([a-z_.]+)"/g)].map((x) => x[1]);
      const onlyLiterals = literals.length > 0 && expr.replace(/"[a-z_.]+"/g, "").replace(/[\w.]+\s*===\s*/g, "").replace(/[?:()\s]/g, "") === "";
      const paidOnes = literals.filter((t) => paidTypes.has(t));
      if (onlyLiterals && paidOnes.length === 0) continue;
      const type = onlyLiterals ? paidOnes[0] : null;
      const spend = /\bspend\s*:\s*([^,\n}]+)/.exec(args) ?? (/[{,]\s*spend\s*[,}]/.test(args) ? ["", "spend"] : null);
      if (!spend) problems.push(`${file}:${ln} starts ${type ? `paid job "${type}"` : "a job whose type is not fixed"} without a spend block`);
      else if (/^null\b/.test(spend[1].trim())) problems.push(`${file}:${ln} starts ${type ? `paid job "${type}"` : "a job"} with spend: null`);
    }
    if (!file.replace(/\\/g, "/").endsWith("web/src/lib/jobs.ts")) {
      for (const m of text.matchAll(/\.from\(\s*["']jobs["']\s*\)\s*\.(insert|upsert)\s*\(/g)) {
        problems.push(`${file}:${lineOf(m.index)} writes a new job row directly; use startJob`);
      }
    }
  }
  return problems;
}

/** All .ts/.tsx files under a folder (tests excluded). */
export function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "node_modules" || name === ".next") continue;
      out.push(...sourceFiles(p));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push({ path: p, text: readFileSync(p, "utf8") });
    }
  }
  return out;
}
