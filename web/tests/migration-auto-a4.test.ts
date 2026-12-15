import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { freshDb, migrationSql } from "./helpers/pglite";
import { SECRET_NAMES } from "@/lib/secret-names";

// Auto video A4: the optional Gemini key is allowed by the secrets name check (full list recreated).

const A4 = "20261215000700_studio_gemini_key.sql";
const BEFORE = readdirSync(join(__dirname, "../../supabase/migrations"))
  .filter((f) => f.endsWith(".sql") && f < A4 && f >= "20261209000200")
  .sort();

const insert = (db: PGlite, name: string) => db.query("insert into studio.secrets (name, ciphertext, iv, auth_tag, last4) values ($1, '\\x00', '\\x00', '\\x00', 'abcd')", [name]);

describe("migration A4 — Gemini key", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...BEFORE, A4]) await db.exec(migrationSql(f));
  }, 120_000);
  afterAll(async () => db.close());

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(A4))).resolves.toBeDefined();
  });

  it("only names the studio schema", () => {
    const sql = migrationSql(A4).replace(/--.*$/gm, "");
    const schemas = [...sql.matchAll(/\b([a-z_]+)\.[a-z_]+\b/g)].map((m) => m[1]);
    expect(new Set(schemas)).toEqual(new Set(["studio"]));
  });

  it("allows every key name the app can save, YouTube sign-ins, and nothing else", async () => {
    for (const name of SECRET_NAMES) await expect(insert(db, name)).resolves.toBeDefined();
    await expect(insert(db, "yt_refresh_handset-graveyard")).resolves.toBeDefined();
    await expect(insert(db, "not_a_key")).rejects.toThrow();
  });
});
