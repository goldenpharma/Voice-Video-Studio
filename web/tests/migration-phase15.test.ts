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
  "20261209001400_studio_shorts.sql",
];
const PHASE15 = "20261209001500_studio_upload_pack.sql";
const TABLES = ["thumbnails", "upload_packs"];
const ALLOWED = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 15 migration", () => {
  let db: PGlite;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE15]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'golden-pharma'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'cards') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE15))).resolves.toBeDefined();
  });

  it("one thumbnail per slot A, B or C; sizes, formats and the picture hash are checked", async () => {
    const t = await db.query<{ ok: boolean; made_with: string; words_on_image: string }>(
      "insert into studio.thumbnails (project_id, slot, path, width, height, bytes, format, phash) values ($1, 'A', 'projects/x/thumbnail/a.png', 1280, 720, 900000, 'png', '0f0f0f0f0f0f0f0f') returning ok, made_with, words_on_image",
      [projectId],
    );
    expect(t.rows[0]).toEqual({ ok: false, made_with: "chatgpt", words_on_image: "" });
    await expect(db.query("insert into studio.thumbnails (project_id, slot) values ($1, 'A')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.thumbnails (project_id, slot) values ($1, 'D')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.thumbnails (project_id, slot, phash) values ($1, 'B', 'not-a-hash')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.thumbnails (project_id, slot, made_with) values ($1, 'B', 'midjourney')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.thumbnails (project_id, slot, width) values ($1, 'B', 0)", [projectId])).rejects.toThrow();
  });

  it("the pack starts empty, with the altered-content switch left automatic", async () => {
    const r = await db.query<{ altered_content: boolean | null; narration_is_ai: boolean; tags: string[]; sections_done: unknown }>(
      "insert into studio.upload_packs (project_id) values ($1) returning altered_content, narration_is_ai, tags, sections_done",
      [projectId],
    );
    expect(r.rows[0]).toEqual({ altered_content: null, narration_is_ai: false, tags: [], sections_done: {} });
    await expect(db.query("insert into studio.upload_packs (project_id) values ($1)", [projectId])).rejects.toThrow();
    await expect(db.query("update studio.upload_packs set hook = repeat('x', 401) where project_id = $1", [projectId])).rejects.toThrow();
  });

  it("goes with the project", async () => {
    await db.query("delete from studio.projects where id = $1", [projectId]);
    const a = await db.query<{ n: number }>("select count(*)::int as n from studio.thumbnails");
    const b = await db.query<{ n: number }>("select count(*)::int as n from studio.upload_packs");
    expect([a.rows[0]!.n, b.rows[0]!.n]).toEqual([0, 0]);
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
    const sql = migrationSql(PHASE15)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'(?:[^']|'')*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });
});
