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
  "20261209001200_studio_editor.sql",
  "20261209001300_studio_text_edit.sql",
];
const PHASE14 = "20261209001400_studio_shorts.sql";
const TABLES = ["short_sources", "shorts"];
const ALLOWED = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 14 migration", () => {
  let db: PGlite;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE14]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'doodle') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE14))).resolves.toBeDefined();
  });

  it("a source has at most one video; moments are 15–60 s and their kinds and states are checked", async () => {
    const s = await db.query<{ id: string; find_status: string; look: string }>("insert into studio.short_sources (project_id, title, look) values ($1, 'Dead phones', 'doodle') returning id, find_status, look", [projectId]);
    expect(s.rows[0]!.find_status).toBe("new");
    const id = s.rows[0]!.id;
    await expect(db.query("insert into studio.short_sources (look) values ('vertical')")).rejects.toThrow();
    const ok = await db.query<{ status: string; framing: string; focus: string; show_channel_name: boolean }>(
      "insert into studio.shorts (source_id, t0, t1, score) values ($1, 10, 52, 80) returning status, framing, focus, show_channel_name",
      [id],
    );
    expect(ok.rows[0]).toMatchObject({ status: "suggested", framing: "fit", show_channel_name: true });
    expect(Number(ok.rows[0]!.focus)).toBe(0.5);
    await expect(db.query("insert into studio.shorts (source_id, t0, t1) values ($1, 0, 61)", [id])).rejects.toThrow();
    await expect(db.query("insert into studio.shorts (source_id, t0, t1) values ($1, 0, 14)", [id])).rejects.toThrow();
    await expect(db.query("insert into studio.shorts (source_id, t0, t1, picked_by) values ($1, 0, 30, 'robot')", [id])).rejects.toThrow();
    await expect(db.query("insert into studio.shorts (source_id, t0, t1, framing) values ($1, 0, 30, 'stretch')", [id])).rejects.toThrow();
    await expect(db.query("insert into studio.shorts (source_id, t0, t1, score) values ($1, 0, 30, 101)", [id])).rejects.toThrow();
    await db.query("delete from studio.short_sources where id = $1", [id]);
    const left = await db.query<{ n: number }>("select count(*)::int as n from studio.shorts");
    expect(left.rows[0]!.n).toBe(0);
  });

  it("a project's sources go with the project; exports keep their words and pauses", async () => {
    await db.query("insert into studio.short_sources (project_id, title) values ($1, 'x')", [projectId]);
    const e = await db.query<{ id: string }>("insert into studio.text_edits (source_kind, name) values ('upload', 'rec') returning id");
    const x = await db.query<{ words: unknown; pauses: unknown }>("insert into studio.text_edit_exports (edit_id) values ($1) returning words, pauses", [e.rows[0]!.id]);
    expect(x.rows[0]).toEqual({ words: [], pauses: [] });
    await db.query("delete from studio.projects where id = $1", [projectId]);
    const left = await db.query<{ n: number }>("select count(*)::int as n from studio.short_sources");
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
    const sql = migrationSql(PHASE14)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'(?:[^']|'')*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });
});
