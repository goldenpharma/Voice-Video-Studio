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
  "20261209001000_studio_recordings.sql",
  "20261209001100_studio_ai_media.sql",
];
const PHASE12 = "20261209001200_studio_editor.sql";
const TABLES = ["caption_overrides", "scene_notes", "scene_revisions"];
const ALLOWED = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 12 migration", () => {
  let db: PGlite;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE12]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'doodle') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE12))).resolves.toBeDefined();
  });

  it("revisions: one seq per project, undone off by default", async () => {
    await db.query("insert into studio.scene_revisions (project_id, seq, patch, inverse, label) values ($1, 1, '{}', '{}', 'Changed the text on scene 3')", [projectId]);
    await expect(db.query("insert into studio.scene_revisions (project_id, seq) values ($1, 1)", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.scene_revisions (project_id, seq) values ($1, 0)", [projectId])).rejects.toThrow();
    const r = await db.query<{ undone: boolean }>("select undone from studio.scene_revisions where project_id = $1", [projectId]);
    expect(r.rows[0]!.undone).toBe(false);
  });

  it("notes need text; caption fixes are one per word; the new columns exist", async () => {
    await db.query("insert into studio.scene_notes (project_id, scene_idx, text) values ($1, 14, 'wrong phone')", [projectId]);
    await expect(db.query("insert into studio.scene_notes (project_id, text) values ($1, '')", [projectId])).rejects.toThrow();
    await db.query("insert into studio.caption_overrides (project_id, word_index, word, text) values ($1, 4, 'nextel', 'Nextel')", [projectId]);
    await expect(db.query("insert into studio.caption_overrides (project_id, word_index, text) values ($1, 4, 'x')", [projectId])).rejects.toThrow();
    for (const [table, col] of [
      ["renders", "scene_hashes"],
      ["voiceovers", "peaks_path"],
      ["music_tracks", "peaks_path"],
      ["scene_plans", "approved_scenes"],
    ]) {
      const c = await db.query("select 1 from information_schema.columns where table_schema = 'studio' and table_name = $1 and column_name = $2", [table, col]);
      expect(c.rows, `${table}.${col}`).toHaveLength(1);
    }
  });

  it("everything goes with its project", async () => {
    await db.query("delete from studio.projects where id = $1", [projectId]);
    for (const t of TABLES) {
      const left = await db.query<{ n: number }>(`select count(*)::int as n from studio.${t}`);
      expect(left.rows[0]!.n).toBe(0);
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
    const sql = migrationSql(PHASE12)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'(?:[^']|'')*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });
});
