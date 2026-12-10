import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript build scripts
import * as scope from "../../scripts/check-schema-scope.mjs";
// @ts-expect-error plain JavaScript build scripts
import * as bundle from "../../scripts/check-no-secrets-in-bundle.mjs";
// @ts-expect-error plain JavaScript build scripts
import * as words from "../../scripts/check-ui-words.mjs";

// Phase 17 task 8: the three safety scripts the build and CI run. Each must catch a planted problem and pass the repo.

describe("schema and bucket scope (rule 7)", () => {
  it("catches another schema, another bucket and a new schema; allows the C3 exceptions", () => {
    expect(scope.sqlProblems("select * from public.orders; create schema gp; insert into storage.buckets (id, name) values ('invoices', 'invoices');", "x.sql")).toEqual([
      "x.sql: names public.orders",
      "x.sql: creates schema gp",
      "x.sql: bucket invoices",
    ]);
    expect(scope.sqlProblems("create schema if not exists studio; references auth.users(id); insert into storage.buckets (id, name) values ('studio-media','studio-media'); select pg_catalog.now(); set search_path = studio, pg_temp;")).toEqual([]);
    expect(scope.codeProblems(`createClient(u, k, { db: { schema: "public" } }); s.storage.from("invoices"); x.schema("studio"); const BUCKET = "studio-media";`, "a.ts")).toEqual(['a.ts: schema "public"', 'a.ts: bucket "invoices"']);
  });

  it("the whole repo passes", () => {
    expect(scope.scan()).toEqual([]);
  });
});

describe("no keys in browser files (rule 8)", () => {
  it("catches a server env name, a set value, a service-role key and a secret key", () => {
    const payload = Buffer.from(JSON.stringify({ role: "service_role", iss: "supabase" })).toString("base64url");
    const anon = Buffer.from(JSON.stringify({ role: "anon", iss: "supabase" })).toString("base64url");
    const text = `x="SUPABASE_SERVICE_ROLE_KEY";y="the-cron-secret-value";z="eyJhbGciOiJIUzI1NiJ9.${payload}.abcdefghijklmno";w="sb_secret_abcdefghijkl"`;
    expect(bundle.findings(text, { names: ["SUPABASE_SERVICE_ROLE_KEY"], values: [["CRON_SECRET", "the-cron-secret-value"]] }, "a.js")).toEqual([
      "a.js: names SUPABASE_SERVICE_ROLE_KEY",
      "a.js: holds the value of CRON_SECRET",
      "a.js: holds a service-role key",
      "a.js: holds a Supabase secret key",
    ]);
    // The public anon key is meant for the browser.
    expect(bundle.findings(`k="eyJhbGciOiJIUzI1NiJ9.${anon}.abcdefghijklmno"`, { names: [], values: [] })).toEqual([]);
  });

  it("only server-only names from .env.example are searched", () => {
    expect(bundle.serverEnvNames("NEXT_PUBLIC_SUPABASE_URL=\nSUPABASE_SERVICE_ROLE_KEY=\n# c\nCRON_SECRET=x\n")).toEqual(["SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET"]);
  });
});

describe("banned UI words", () => {
  it("finds JSON, null, undefined, stack trace and job type names in what people read, not in code", () => {
    const found = words.userStrings(`<p>Could not read the JSON file</p><Button label="Run voice.generate" />; return { ok: false, error: "Value was undefined" }; const x = a => b > c ? null : d < e;`, true);
    expect(found).toEqual(["Could not read the JSON file", "Run voice.generate", "Value was undefined"]);
    expect(found.map((s: string) => words.badWords(s, ["voice.generate"]))).toEqual([["JSON"], ["voice.generate"], ["undefined"]]);
    expect(words.badWords("Here is the stack trace", [])).toEqual(["stack trace"]);
  });

  it("the whole app passes", () => {
    expect(words.scan().problems).toEqual([]);
  });
});
