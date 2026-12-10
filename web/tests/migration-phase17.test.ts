import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

// Phase 17 migration: transfer log, self-test runs, price "last changed by", ledger indexes and four settings.

const FILES = [
  "20261209000200_studio_channels_projects.sql",
  "20261209000300_studio_jobs.sql",
  "20261209000400_studio_voice.sql",
  "20261209000500_studio_alignment.sql",
  "20261209000600_studio_research.sql",
  "20261209000700_studio_scenes.sql",
  "20261209000800_studio_assets.sql",
  "20261209000900_studio_renders.sql",
  "20261209001000_studio_recordings.sql",
  "20261209001100_studio_ai_media.sql",
  "20261209001200_studio_editor.sql",
  "20261209001300_studio_text_edit.sql",
  "20261209001400_studio_shorts.sql",
  "20261209001500_studio_upload_pack.sql",
  "20261209001600_studio_uploads.sql",
];
const PHASE17 = "20261209001700_studio_usage.sql";

describe("phase 17 migration", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE17]) await db.exec(migrationSql(f));
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE17))).resolves.toBeDefined();
  });

  it("only names the studio schema", () => {
    const sql = migrationSql(PHASE17).replace(/--.*$/gm, "");
    const schemas = [...sql.matchAll(/\b([a-z_]+)\.[a-z_]+\b/g)].map((m) => m[1]);
    expect(new Set(schemas)).toEqual(new Set(["studio"]));
  });

  it("transfer log accepts browser and worker rows only, with no negative bytes", async () => {
    await db.query("insert into studio.transfer_log (bytes, who) values (100, 'browser'), (5, 'worker')");
    await expect(db.query("insert into studio.transfer_log (bytes, who) values (1, 'robot')")).rejects.toThrow();
    await expect(db.query("insert into studio.transfer_log (bytes, who) values (-1, 'browser')")).rejects.toThrow();
  });

  it("allows one running self-test per look", async () => {
    await db.query("insert into studio.selftest_runs (look, mode) values ('doodle', 'pretend')");
    await expect(db.query("insert into studio.selftest_runs (look, mode) values ('doodle', 'pretend')")).rejects.toThrow();
    await db.query("insert into studio.selftest_runs (look, mode) values ('maps', 'real')");
    await db.query("update studio.selftest_runs set status = 'passed' where look = 'doodle'");
    await db.query("insert into studio.selftest_runs (look, mode) values ('doodle', 'pretend')");
    await expect(db.query("insert into studio.selftest_runs (look, mode) values ('other', 'pretend')")).rejects.toThrow();
  });

  it("seeds the usage settings and keeps service-role-only access", async () => {
    const r = await db.query<{ key: string; value: unknown }>("select key, value from studio.settings where key in ('modal_free_credit_usd','egress_warn_gb','egress_stop_warn_gb','supabase_egress_quota_gb') order by key");
    expect(Object.fromEntries(r.rows.map((x) => [x.key, x.value]))).toEqual({ egress_stop_warn_gb: 150, egress_warn_gb: 50, modal_free_credit_usd: 30, supabase_egress_quota_gb: 250 });
    const g = await db.query<{ grantee: string }>("select distinct grantee from information_schema.role_table_grants where table_schema = 'studio' and table_name in ('transfer_log','selftest_runs')");
    expect(g.rows.map((x) => x.grantee)).not.toContain("anon");
    const cols = await db.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'studio' and table_name = 'price_table' and column_name = 'updated_by'");
    expect(cols.rows).toHaveLength(1);
  });
});
