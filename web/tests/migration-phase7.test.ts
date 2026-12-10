import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

const FILES = [
  "20261209000200_studio_channels_projects.sql",
  "20261209000300_studio_jobs.sql",
  "20261209000400_studio_voice.sql",
  "20261209000500_studio_alignment.sql",
  "20261209000600_studio_research.sql",
];
const PHASE7 = "20261209000700_studio_scenes.sql";
const ALLOWED_SCHEMAS = new Set(["studio", "pg_catalog", "extensions"]);
const TABLES = ["content_check_events", "scene_plans", "scenes"];

describe("phase 7 migration", () => {
  let db: PGlite;
  let projectId: string;
  let planId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE7]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string; character_style: string }>(
      "insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'doodle') returning id, character_style",
      [ch.rows[0]!.id],
    );
    projectId = p.rows[0]!.id;
    expect(p.rows[0]!.character_style).toBe("stick");
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE7))).resolves.toBeDefined();
  });

  it("keeps plan versions, statuses and character styles to the allowed values", async () => {
    const r = await db.query<{ id: string; status: string; summary_lines: string[] }>(
      "insert into studio.scene_plans (project_id, look) values ($1, 'doodle') returning id, status, summary_lines",
      [projectId],
    );
    planId = r.rows[0]!.id;
    expect(r.rows[0]).toMatchObject({ status: "draft", summary_lines: [] });
    await expect(db.query("insert into studio.scene_plans (project_id, look) values ($1, 'doodle')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.scene_plans (project_id, version, look, status) values ($1, 2, 'doodle', 'maybe')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.scene_plans (project_id, version, look, character_style) values ($1, 3, 'doodle', 'faces')", [projectId])).rejects.toThrow();
    await expect(db.query("update studio.projects set character_style = 'robot' where id = $1", [projectId])).rejects.toThrow();
    const eleven = Array.from({ length: 11 }, (_, i) => `line ${i}`);
    await expect(db.query("update studio.scene_plans set summary_lines = $2 where id = $1", [planId, eleven])).rejects.toThrow();
  });

  it("keeps one scene per position, a real time range and known needs", async () => {
    await db.query("insert into studio.scenes (project_id, plan_id, idx, t0, t1, kind) values ($1, $2, 1, 0, 4.1, 'doodle')", [projectId, planId]);
    await expect(db.query("insert into studio.scenes (project_id, plan_id, idx, t0, t1, kind) values ($1, $2, 1, 4.1, 8, 'doodle')", [projectId, planId])).rejects.toThrow();
    await expect(db.query("insert into studio.scenes (project_id, plan_id, idx, t0, t1, kind) values ($1, $2, 2, 5, 5, 'doodle')", [projectId, planId])).rejects.toThrow();
    await expect(db.query("insert into studio.scenes (project_id, plan_id, idx, t0, t1, kind, needs) values ($1, $2, 3, 5, 6, 'doodle', '{face}')", [projectId, planId])).rejects.toThrow();
    const ok = await db.query<{ needs: string[] }>("insert into studio.scenes (project_id, plan_id, idx, t0, t1, kind, needs) values ($1, $2, 2, 4.1, 8, 'photo_full', '{photo}') returning needs", [projectId, planId]);
    expect(ok.rows[0]!.needs).toEqual(["photo"]);
  });

  it("removes a video's plans, scenes and content events with it", async () => {
    await db.query("insert into studio.content_check_events (project_id, where_text, matched) values ($1, 'scene 2 prompt', '{casino}')", [projectId]);
    await db.query("delete from studio.projects where id = $1", [projectId]);
    for (const t of TABLES) {
      const r = await db.query<{ n: number }>(`select count(*)::int as n from studio.${t} where project_id = $1`, [projectId]);
      expect(r.rows[0]?.n).toBe(0);
    }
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
    const sql = migrationSql(PHASE7)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED_SCHEMAS.has(s))).toEqual([]);
  });
});
