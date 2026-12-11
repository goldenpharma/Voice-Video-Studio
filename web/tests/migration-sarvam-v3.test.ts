import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

// 11/12/2026: Sarvam bulbul:v3 speakers and the claude-sonnet-5-5 default.

const BEFORE = [
  "20261209000200_studio_channels_projects.sql",
  "20261209000300_studio_jobs.sql",
  "20261209000400_studio_voice.sql",
  "20261209000500_studio_alignment.sql",
  "20261209000600_studio_research.sql",
];
const FIX = "20261211000100_studio_sarvam_v3_claude_default.sql";

describe("Sarvam v3 / Claude default migration", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of BEFORE) await db.exec(migrationSql(f));
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("renames the two Tamil voices in place (same ids) and runs twice", async () => {
    const before = await db.query<{ id: string; provider_voice_id: string }>("select id, provider_voice_id from studio.voices where provider = 'sarvam' order by provider_voice_id");
    await db.exec(migrationSql(FIX));
    await db.exec(migrationSql(FIX));
    const after = await db.query<{ id: string; provider_voice_id: string; name: string }>("select id, provider_voice_id, name from studio.voices where provider = 'sarvam'");
    const byId = new Map(after.rows.map((r) => [r.id, r]));
    const anushka = before.rows.find((r) => r.provider_voice_id === "anushka")!;
    const karun = before.rows.find((r) => r.provider_voice_id === "karun")!;
    expect(byId.get(anushka.id)).toMatchObject({ provider_voice_id: "vijay", name: "Vijay" });
    expect(byId.get(karun.id)).toMatchObject({ provider_voice_id: "gokul", name: "Gokul" });
    expect(after.rows).toHaveLength(2);
  });

  it("moves the old Claude default to claude-sonnet-5-5 at $2 / $10, and leaves an owner's own choice alone", async () => {
    const s = await db.query<{ key: string; value: unknown }>("select key, value from studio.settings where key in ('claude_model','claude_price_in_usd_per_mtok','claude_price_out_usd_per_mtok') order by key");
    expect(Object.fromEntries(s.rows.map((r) => [r.key, r.value]))).toEqual({
      claude_model: "claude-sonnet-5-5",
      claude_price_in_usd_per_mtok: 2,
      claude_price_out_usd_per_mtok: 10,
    });
    await db.query("update studio.settings set value = '\"claude-opus-5-5\"' where key = 'claude_model'");
    await db.query("update studio.settings set value = '4' where key = 'claude_price_in_usd_per_mtok'");
    await db.exec(migrationSql(FIX));
    const m = await db.query<{ value: unknown }>("select value from studio.settings where key = 'claude_model'");
    expect(m.rows[0]?.value).toBe("claude-opus-5-5");
  });

  it("only names the studio schema", () => {
    const sql = migrationSql(FIX).replace(/--.*$/gm, "").replace(/'[^']*'/g, "''");
    const schemas = [...sql.matchAll(/\b([a-z_]+)\.[a-z_]+\b/g)].map((m) => m[1]);
    expect(new Set(schemas)).toEqual(new Set(["studio"]));
  });
});

describe("Sarvam price migration (₹2 per 1,000 characters)", () => {
  let db: PGlite;
  const PRICE = "20261211000200_studio_sarvam_price_v3.sql";
  beforeAll(async () => {
    db = await freshDb();
    for (const f of BEFORE) await db.exec(migrationSql(f));
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("moves the seeded ₹1.50 price to ₹2, twice is fine, and keeps a price the owner changed", async () => {
    const read = async () => Number((await db.query<{ price_inr: string }>("select price_inr from studio.price_table where key = 'sarvam.tts'")).rows[0]!.price_inr);
    expect(await read()).toBe(0.0015);
    await db.exec(migrationSql(PRICE));
    await db.exec(migrationSql(PRICE));
    expect(await read()).toBe(0.002);
    await db.exec("update studio.price_table set price_inr = 0.003 where key = 'sarvam.tts'");
    await db.exec(migrationSql(PRICE));
    expect(await read()).toBe(0.003);
    expect(migrationSql(PRICE)).not.toMatch(/\b(public|auth|storage)\./);
  });
});
