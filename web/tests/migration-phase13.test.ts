import { readFileSync } from "node:fs";
import path from "node:path";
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
];
const PHASE13 = "20261209001300_studio_text_edit.sql";
const TABLES = ["text_edit_exports", "text_edit_ops", "text_edit_revoices", "text_edits"];
const ALLOWED = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 13 migration", () => {
  let db: PGlite;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE13]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'doodle') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE13))).resolves.toBeDefined();
  });

  it("an upload needs no project; states and kinds are checked; history is one seq per edit", async () => {
    const e = await db.query<{ id: string; status: string; state: unknown }>("insert into studio.text_edits (source_kind, name) values ('upload', 'screen.mp4') returning id, status, state");
    expect(e.rows[0]!.status).toBe("reading");
    expect(e.rows[0]!.state).toEqual({});
    const id = e.rows[0]!.id;
    await expect(db.query("insert into studio.text_edits (source_kind) values ('youtube')")).rejects.toThrow();
    await expect(db.query("update studio.text_edits set status = 'done' where id = $1", [id])).rejects.toThrow();
    await db.query("insert into studio.text_edit_ops (edit_id, seq, label) values ($1, 1, 'Cut 4 words')", [id]);
    await expect(db.query("insert into studio.text_edit_ops (edit_id, seq) values ($1, 1)", [id])).rejects.toThrow();
    await expect(db.query("insert into studio.text_edit_revoices (edit_id, sentence_from, sentence_to, new_text) values ($1, 5, 4, 'x')", [id])).rejects.toThrow();
    await db.query("insert into studio.text_edit_revoices (edit_id, sentence_from, sentence_to, new_text) values ($1, 4, 9, 'A new line.')", [id]);
    await db.query("insert into studio.text_edit_exports (edit_id, cuts) values ($1, 143)", [id]);
    await db.query("delete from studio.text_edits where id = $1", [id]);
    for (const t of TABLES) {
      const left = await db.query<{ n: number }>(`select count(*)::int as n from studio.${t}`);
      expect(left.rows[0]!.n).toBe(0);
    }
  });

  it("a built video's edit goes with its project", async () => {
    await db.query("insert into studio.text_edits (project_id, source_kind, name) values ($1, 'render', 'Full video')", [projectId]);
    await db.query("delete from studio.projects where id = $1", [projectId]);
    const left = await db.query<{ n: number }>("select count(*)::int as n from studio.text_edits");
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
    const sql = migrationSql(PHASE13)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'(?:[^']|'')*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });

  it("the app's filler list is the shared one", () => {
    const root = path.resolve(__dirname, "../..");
    expect(JSON.parse(readFileSync(path.join(root, "web/src/lib/shared/fillers.json"), "utf8"))).toEqual(JSON.parse(readFileSync(path.join(root, "shared/fillers.json"), "utf8")));
  });
});
