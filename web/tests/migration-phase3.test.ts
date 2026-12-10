import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

const PHASE2 = "20261209000200_studio_channels_projects.sql";
const PHASE3 = "20261209000300_studio_jobs.sql";
const ALLOWED_SCHEMAS = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 3 migration", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
    await db.exec(migrationSql(PHASE2));
    await db.exec(migrationSql(PHASE3));
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE3))).resolves.toBeDefined();
    const r = await db.query<{ n: number }>("select count(*)::int as n from studio.price_table where meter = 'modal'");
    expect(r.rows[0]?.n).toBe(3);
  });

  it("seeds the three Modal prices", async () => {
    const r = await db.query<{ key: string; price_usd: string }>("select key, price_usd::text from studio.price_table order by key");
    expect(r.rows).toEqual([
      { key: "modal.cpu_core_second", price_usd: "0.0000131" },
      { key: "modal.memory_gb_second", price_usd: "0.00000222" },
      { key: "modal.t4_second", price_usd: "0.000164" },
    ]);
  });

  it("stores a job with sensible defaults and refuses bad values", async () => {
    const r = await db.query<Record<string, unknown>>("insert into studio.jobs (type, title) values ('system.ping', 'Test') returning *");
    expect(r.rows[0]).toMatchObject({ status: "queued", percent: 0, attempt: 1, last_seq: 0, compute: "cpu", project_id: null });
    await expect(db.query("insert into studio.jobs (type) values ('Bad Type')")).rejects.toThrow();
    await expect(db.query("insert into studio.jobs (type, status) values ('system.ping', 'lost')")).rejects.toThrow();
    await expect(db.query("insert into studio.jobs (type, attempt) values ('system.ping', 3)")).rejects.toThrow();
    await expect(db.query("insert into studio.jobs (type, compute) values ('system.ping', 'tpu')")).rejects.toThrow();
  });

  it("keeps the job when its project is deleted (project link cleared)", async () => {
    const p = await db.query<{ id: string }>(
      `insert into studio.projects (channel_id, title, start_mode, look)
       select id, 'T', 'script', 'doodle' from studio.channels limit 1 returning id`,
    );
    const pid = p.rows[0]!.id;
    const j = await db.query<{ id: string }>("insert into studio.jobs (type, project_id) values ('system.ping', $1) returning id", [pid]);
    await db.query("delete from studio.projects where id = $1", [pid]);
    const after = await db.query<{ project_id: string | null }>("select project_id from studio.jobs where id = $1", [j.rows[0]!.id]);
    expect(after.rows[0]?.project_id).toBeNull();
  });

  it("turns RLS on for jobs", async () => {
    const r = await db.query<{ relrowsecurity: boolean }>(
      "select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'studio' and c.relname = 'jobs'",
    );
    expect(r.rows[0]?.relrowsecurity).toBe(true);
  });

  it("names no schema other than studio", () => {
    const sql = migrationSql(PHASE3)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED_SCHEMAS.has(s))).toEqual([]);
  });
});
