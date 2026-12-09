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
];
const PHASE8 = "20261209000800_studio_assets.sql";
const TABLES = ["assets", "scene_assets"];
// Table aliases used inside the credits view (not schemas).
const ALLOWED = new Set(["studio", "pg_catalog", "extensions", "sa", "a", "s", "p"]);

describe("phase 8 migration", () => {
  let db: PGlite;
  let projectId: string;
  let planId: string;
  let sceneIds: string[];
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE8]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'doodle') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
    const plan = await db.query<{ id: string }>("insert into studio.scene_plans (project_id, look) values ($1, 'doodle') returning id", [projectId]);
    planId = plan.rows[0]!.id;
    sceneIds = [];
    for (const [i, t0] of [[1, 0], [2, 4], [3, 8]] as const) {
      const s = await db.query<{ id: string }>("insert into studio.scenes (project_id, plan_id, idx, t0, t1, kind, needs) values ($1, $2, $3, $4, $5, 'photo_full', '{photo}') returning id", [projectId, planId, i, t0, t0 + 4]);
      sceneIds.push(s.rows[0]!.id);
    }
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE8))).resolves.toBeDefined();
  });

  it("keeps kinds, sources, gates and treatments to the allowed values", async () => {
    const ok = await db.query<{ gate: string; fetch_state: string; cutout_tolerance: number; real_person_owner_supplied: boolean }>(
      "insert into studio.assets (project_id, kind, source, title) values ($1, 'photo', 'wikimedia', 'Phone') returning gate, fetch_state, cutout_tolerance, real_person_owner_supplied",
      [projectId],
    );
    expect(ok.rows[0]).toEqual({ gate: "not_checked", fetch_state: "fetching", cutout_tolerance: 18, real_person_owner_supplied: false });
    await expect(db.query("insert into studio.assets (kind, source) values ('gif', 'upload')")).rejects.toThrow();
    await expect(db.query("insert into studio.assets (kind, source) values ('photo', 'google')")).rejects.toThrow();
    await expect(db.query("insert into studio.assets (kind, source, gate) values ('photo', 'upload', 'maybe')")).rejects.toThrow();
    await expect(db.query("insert into studio.assets (kind, source, treatment) values ('photo', 'upload', 'sticker')")).rejects.toThrow();
  });

  it("keeps one asset per scene slot and lets owner_needed rows have no asset", async () => {
    const a = await db.query<{ id: string }>("insert into studio.assets (project_id, kind, source, title, credit_line, licence, page_url) values ($1, 'photo', 'wikimedia', 'Nextel phone', 'Nextel phone — photo by Jane Doe, CC BY-SA 4.0', 'CC BY-SA 4.0', 'https://commons.wikimedia.org/wiki/File:N.jpg') returning id", [projectId]);
    const assetId = a.rows[0]!.id;
    await db.query("insert into studio.scene_assets (scene_id, slot, project_id, asset_id) values ($1, 'main', $2, $3)", [sceneIds[1], projectId, assetId]);
    await db.query("insert into studio.scene_assets (scene_id, slot, project_id, asset_id) values ($1, 'main', $2, $3)", [sceneIds[2], projectId, assetId]);
    await expect(db.query("insert into studio.scene_assets (scene_id, slot, project_id, asset_id) values ($1, 'main', $2, $3)", [sceneIds[1], projectId, assetId])).rejects.toThrow();
    await expect(db.query("insert into studio.scene_assets (scene_id, slot, project_id, asset_id) values ($1, 'c', $2, $3)", [sceneIds[1], projectId, assetId])).rejects.toThrow();
    await expect(db.query("insert into studio.scene_assets (scene_id, slot, project_id, state) values ($1, 'main', $2, 'attached')", [sceneIds[0], projectId])).rejects.toThrow();
    await db.query("insert into studio.scene_assets (scene_id, slot, project_id, state) values ($1, 'main', $2, 'owner_needed')", [sceneIds[0], projectId]);
  });

  it("lists credits once per asset at its first scene, kept when the scene rows are rewritten", async () => {
    const r = await db.query<{ first_scene_idx: number; credit_line: string }>("select first_scene_idx, credit_line from studio.project_credits where project_id = $1", [projectId]);
    expect(r.rows).toEqual([{ first_scene_idx: 2, credit_line: "Nextel phone — photo by Jane Doe, CC BY-SA 4.0" }]);
    // The Scenes tab rewrites scene rows (delete + insert with the same ids); the slot rows stay.
    await db.query("delete from studio.scenes where plan_id = $1", [planId]);
    const left = await db.query<{ n: number }>("select count(*)::int as n from studio.scene_assets where project_id = $1", [projectId]);
    expect(left.rows[0]!.n).toBe(3);
  });

  it("removes slot rows with the video and keeps the asset records", async () => {
    await db.query("delete from studio.projects where id = $1", [projectId]);
    const slots = await db.query<{ n: number }>("select count(*)::int as n from studio.scene_assets");
    expect(slots.rows[0]!.n).toBe(0);
    const assets = await db.query<{ n: number }>("select count(*)::int as n from studio.assets where project_id is null and title = 'Nextel phone'");
    expect(assets.rows[0]!.n).toBe(1);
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
    const sql = migrationSql(PHASE8)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });
});
