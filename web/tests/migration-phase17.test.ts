import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

// Phase 17 migration: data-out log, self-test runs, price "changed by", ledger indexes, the once-a-day Modal
// overflow row and the usage settings. Run on the in-memory Postgres only (never on the live project).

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

  it("creates its tables with RLS on and no policies", async () => {
    const t = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'studio' and c.relname in ('transfer_log', 'selftest_runs') order by 1",
    );
    expect(t.rows.map((r) => [r.relname, r.relrowsecurity])).toEqual([
      ["selftest_runs", true],
      ["transfer_log", true],
    ]);
    const p = await db.query("select 1 from pg_policies where schemaname = 'studio' and tablename in ('transfer_log', 'selftest_runs')");
    expect(p.rows).toHaveLength(0);
  });

  it("logs transfers for the browser or the worker only", async () => {
    await db.query("insert into studio.transfer_log (bytes, who) values (1000, 'browser'), (2000, 'worker')");
    await expect(db.query("insert into studio.transfer_log (bytes, who) values (10, 'robot')")).rejects.toThrow();
    await expect(db.query("insert into studio.transfer_log (bytes, who) values (-1, 'browser')")).rejects.toThrow();
  });

  it("keeps self-test runs to the four looks and two modes", async () => {
    await db.query("insert into studio.selftest_runs (look, mode) values ('doodle', 'pretend')");
    await expect(db.query("insert into studio.selftest_runs (look, mode) values ('cartoon', 'pretend')")).rejects.toThrow();
    await expect(db.query("insert into studio.selftest_runs (look, mode) values ('maps', 'live')")).rejects.toThrow();
    await expect(db.query("insert into studio.selftest_runs (look, mode, status) values ('maps', 'real', 'done')")).rejects.toThrow();
  });

  it("allows one Modal overflow row per day only", async () => {
    const ins = "insert into studio.cost_ledger (meter, provider, action, amount_inr, status, note) values ('paid', 'modal', 'modal.overflow', 10, 'final', $1)";
    await db.query(ins, ["2026-12-09"]);
    await expect(db.query(ins, ["2026-12-09"])).rejects.toThrow();
    await db.query(ins, ["2026-12-10"]);
    // Other ledger rows with the same note are not affected.
    await db.query("insert into studio.cost_ledger (meter, provider, action, amount_inr, note) values ('paid', 'sarvam', 'voice', 1, '2026-12-09')");
  });

  it("seeds the usage settings and the price changed-by column", async () => {
    const s = await db.query<{ key: string; value: unknown }>(
      "select key, value from studio.settings where key in ('modal_free_credit_usd', 'egress_warn_gb', 'egress_stop_warn_gb', 'supabase_egress_quota_gb', 'selftest_pretend', 'selftest_auto_approve') order by key",
    );
    expect(Object.fromEntries(s.rows.map((r) => [r.key, r.value]))).toEqual({
      egress_stop_warn_gb: 150,
      egress_warn_gb: 50,
      modal_free_credit_usd: 30,
      selftest_auto_approve: true,
      selftest_pretend: true,
      supabase_egress_quota_gb: 250,
    });
    const c = await db.query("select column_name from information_schema.columns where table_schema = 'studio' and table_name = 'price_table' and column_name = 'updated_by'");
    expect(c.rows).toHaveLength(1);
  });

  it("names no schema other than studio (and the allowed built-ins)", () => {
    const sql = migrationSql(PHASE17)
      .replace(/--.*$/gm, "")
      .replace(/'[^']*'/g, "''");
    const schemas = [...sql.matchAll(/\b([a-z_]+)\.[a-z_]+/g)].map((m) => m[1]);
    expect(new Set(schemas)).toEqual(new Set(["studio"]));
  });
});
