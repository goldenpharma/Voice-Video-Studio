#!/usr/bin/env node
// CI rule (Phase 17): fails if a paid worker job is started without a `spend` block, or a job row is written
// anywhere but startJob. Run from the repo root: node scripts/check-paid-jobs.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findPaidJobViolations, paidTypesFrom, sourceFiles } from "./lib/paid-jobs.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const paid = paidTypesFrom(readFileSync(path.join(root, "web/src/lib/job-types.ts"), "utf8"));
const problems = findPaidJobViolations(
  sourceFiles(path.join(root, "web/src")).map((f) => ({ ...f, path: path.relative(root, f.path) })),
  paid,
);
if (problems.length) {
  console.error(`Paid jobs without a cost check (${problems.length}):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`Paid jobs check passed (${paid.size} paid job types).`);
