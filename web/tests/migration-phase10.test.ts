import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

const FILES = [
  "20261209000200_studio_channels_projects.sql",
  "20261209000300_studio_jobs.sql",
  "20261209000400_studio_voice.sql",
  "20261209000500_studio_alignment.sql",
  "20261209000600_studio_research.sql",
  "20261209000700_studio_scenes.sql",
  "20261209000800_studio_assets.sql",
  "20261209000900_studio_renders.sql",
];
const PHASE10 = "20261209001000_studio_recordings.sql";
const TABLES = ["project_sides", "recording_crops", "recording_sections"];
const ALLOWED = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 10 migration", () => {
  let db: PGlite;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE10]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'cards') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE10))).resolves.toBeDefined();
  });

  it("keeps one side per project and slot, slots A to C, palette colours only", async () => {
    await db.query("insert into studio.project_sides (project_id, slot, name, colour) values ($1, 'A', 'CLAUDE APP', 'blue')", [projectId]);
    await expect(db.query("insert into studio.project_sides (project_id, slot, name) values ($1, 'A', 'again')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.project_sides (project_id, slot) values ($1, 'D')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.project_sides (project_id, slot, colour) values ($1, 'B', 'pink')", [projectId])).rejects.toThrow();
  });

  it("sections end after they start; crops and sections go with their side", async () => {
    const s = await db.query<{ id: string }>("insert into studio.project_sides (project_id, slot, name, colour) values ($1, 'B', 'CLAUDE CODE', 'orange') returning id", [projectId]);
    const side = s.rows[0]!.id;
    await db.query("insert into studio.recording_sections (side_id, name, t0, t1) values ($1, 'Step 3 — gears', 14, 21.5)", [side]);
    await expect(db.query("insert into studio.recording_sections (side_id, name, t0, t1) values ($1, 'bad', 10, 9)", [side])).rejects.toThrow();
    await expect(db.query("insert into studio.recording_sections (side_id, name, t0, t1) values ($1, '', 1, 4)", [side])).rejects.toThrow();
    await db.query(`insert into studio.recording_crops (side_id, name, box) values ($1, 'anchor close-up', '{"x0":10,"y0":20,"x1":400,"y1":300}')`, [side]);
    await expect(db.query(`insert into studio.recording_crops (side_id, name, box) values ($1, 'x', '[1,2]')`, [side])).rejects.toThrow();
    await db.query("delete from studio.project_sides where id = $1", [side]);
    const left = await db.query<{ n: number }>("select (select count(*) from studio.recording_sections where side_id = $1)::int + (select count(*) from studio.recording_crops where side_id = $1)::int as n", [side]);
    expect(left.rows[0]!.n).toBe(0);
  });

  it("turns RLS on for every new table", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'studio' and c.relname = any($1) and c.relkind = 'r' order by 1`,
      [TABLES],
    );
    expect(r.rows.map((x) => x.relname)).toEqual(TABLES);
    expect(r.rows.every((x) => x.relrowsecurity)).toBe(true);
  });

  it("names no schema other than studio", () => {
    const sql = migrationSql(PHASE10)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });
});
