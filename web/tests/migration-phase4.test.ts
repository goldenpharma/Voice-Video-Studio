import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

const PHASE2 = "20261209000200_studio_channels_projects.sql";
const PHASE3 = "20261209000300_studio_jobs.sql";
const PHASE4 = "20261209000400_studio_voice.sql";
const ALLOWED_SCHEMAS = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 4 migration", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
    await db.exec(migrationSql(PHASE2));
    await db.exec(migrationSql(PHASE3));
    await db.exec(migrationSql(PHASE4));
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE4))).resolves.toBeDefined();
    const r = await db.query<{ n: number }>("select count(*)::int as n from studio.voices");
    expect(r.rows[0]?.n).toBe(18);
  });

  it("seeds 8 Kokoro, 8 Chirp and 2 Sarvam voices", async () => {
    const r = await db.query<{ provider: string; n: number; paid: boolean }>(
      "select provider, count(*)::int as n, bool_and(is_paid) as paid from studio.voices group by provider order by provider",
    );
    expect(r.rows).toEqual([
      { provider: "google_chirp", n: 8, paid: true },
      { provider: "kokoro", n: 8, paid: false },
      { provider: "sarvam", n: 2, paid: true },
    ]);
    const tamil = await db.query<{ provider_voice_id: string }>("select provider_voice_id from studio.voices where language = 'ta' order by 1");
    expect(tamil.rows.map((x) => x.provider_voice_id)).toEqual(["anushka", "karun"]);
  });

  it("seeds the three voice prices", async () => {
    const r = await db.query<{ key: string; price_usd: string | null; price_inr: string | null; free: string }>(
      "select key, price_usd::text, price_inr::text, free_units_per_month::text as free from studio.price_table where key in ('elevenlabs.tts','google.chirp3','sarvam.tts') order by key",
    );
    expect(r.rows).toEqual([
      { key: "elevenlabs.tts", price_usd: null, price_inr: "0", free: "0" },
      { key: "google.chirp3", price_usd: "0.00003", price_inr: null, free: "1000000" },
      { key: "sarvam.tts", price_usd: null, price_inr: "0.0015", free: "0" },
    ]);
  });

  it("refuses a clone without the consent record (rule 9)", async () => {
    await expect(
      db.query("insert into studio.voices (provider, provider_voice_id, name, is_clone) values ('chatterbox', 'x1', 'Me', true)"),
    ).rejects.toThrow();
    const m = await db.query<{ id: string }>("select id from studio.members limit 1");
    await expect(
      db.query(
        "insert into studio.voices (provider, provider_voice_id, name, is_clone, consent_text, consent_by, consent_at) values ('chatterbox', 'x2', 'Me', true, 'This is my voice or I have written permission', $1, now())",
        [m.rows[0]!.id],
      ),
    ).resolves.toBeDefined();
  });

  it("stores a take with chunks and refuses bad states", async () => {
    const v = await db.query<{ id: string }>("select id from studio.voices where provider_voice_id = 'af_heart'");
    const t = await db.query<{ id: string; status: string; chosen: boolean }>(
      "insert into studio.voice_takes (voice_id, script_text, chars) values ($1, 'Hello.', 6) returning id, status, chosen",
      [v.rows[0]!.id],
    );
    expect(t.rows[0]).toMatchObject({ status: "draft", chosen: false });
    const take = t.rows[0]!.id;
    await db.query("insert into studio.voice_chunks (take_id, idx, text, chars) values ($1, 0, 'Hello.', 6)", [take]);
    await expect(db.query("insert into studio.voice_chunks (take_id, idx, text) values ($1, 0, 'Again.')", [take])).rejects.toThrow();
    await expect(db.query("insert into studio.voice_chunks (take_id, idx, text, status) values ($1, 1, 'x', 'lost')", [take])).rejects.toThrow();
    await expect(db.query("insert into studio.voice_takes (status) values ('lost')")).rejects.toThrow();
    await db.query("delete from studio.voice_takes where id = $1", [take]);
    const left = await db.query<{ n: number }>("select count(*)::int as n from studio.voice_chunks where take_id = $1", [take]);
    expect(left.rows[0]?.n).toBe(0);
  });

  it("links a channel's default voice and clears it when the voice goes", async () => {
    const v = await db.query<{ id: string }>(
      "insert into studio.voices (provider, provider_voice_id, name) values ('elevenlabs', 'tmp1', 'Tmp') returning id",
    );
    await db.query("update studio.channels set default_voice_id = $1 where slug = 'handset-graveyard'", [v.rows[0]!.id]);
    await expect(db.query("update studio.channels set default_voice_id = gen_random_uuid() where slug = 'handset-graveyard'")).rejects.toThrow();
    await db.query("delete from studio.voices where id = $1", [v.rows[0]!.id]);
    const c = await db.query<{ default_voice_id: string | null }>("select default_voice_id from studio.channels where slug = 'handset-graveyard'");
    expect(c.rows[0]?.default_voice_id).toBeNull();
  });

  it("keeps one pronunciation per written form and channel", async () => {
    await db.query("insert into studio.pronunciations (written, spoken) values ('iDEN', 'eye den')");
    await expect(db.query("insert into studio.pronunciations (written, spoken) values ('IDEN', 'eye-den')")).rejects.toThrow();
  });

  it("turns RLS on for every new table", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'studio' and c.relname in ('voices','voice_favourites','pronunciations','voice_takes','voice_chunks') and c.relkind = 'r' order by 1",
    );
    expect(r.rows).toHaveLength(5);
    expect(r.rows.every((x) => x.relrowsecurity)).toBe(true);
  });

  it("names no schema other than studio", () => {
    const sql = migrationSql(PHASE4)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED_SCHEMAS.has(s))).toEqual([]);
  });
});
