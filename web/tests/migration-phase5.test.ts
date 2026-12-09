import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

const PHASE2 = "20261209000200_studio_channels_projects.sql";
const PHASE3 = "20261209000300_studio_jobs.sql";
const PHASE4 = "20261209000400_studio_voice.sql";
const PHASE5 = "20261209000500_studio_alignment.sql";
const ALLOWED_SCHEMAS = new Set(["studio", "pg_catalog", "extensions"]);
const TABLES = ["alignments", "caption_styles", "chapters", "subtitle_texts", "transcripts", "voiceovers"];

describe("phase 5 migration", () => {
  let db: PGlite;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [PHASE2, PHASE3, PHASE4, PHASE5]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>(
      "insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'doodle') returning id",
      [ch.rows[0]!.id],
    );
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error and keeps four caption styles", async () => {
    await expect(db.exec(migrationSql(PHASE5))).resolves.toBeDefined();
    const r = await db.query<{ slug: string; builtin: boolean }>("select slug, builtin from studio.caption_styles order by slug");
    expect(r.rows).toEqual([
      { slug: "big-outline", builtin: true },
      { slug: "bold-pop", builtin: true },
      { slug: "clean-bar", builtin: true },
      { slug: "typewriter", builtin: true },
    ]);
  });

  it("bold pop highlights the current word in the accent red", async () => {
    const r = await db.query<{ config: { highlight: string; words_per_cue: number } }>("select config from studio.caption_styles where slug = 'bold-pop'");
    expect(r.rows[0]!.config.highlight).toBe("#D03F2D");
    expect(r.rows[0]!.config.words_per_cue).toBeLessThanOrEqual(4);
  });

  it("adds caption choices to projects with burn-in off by default", async () => {
    const r = await db.query<{ burn_captions: boolean; caption_style_id: string | null; caption_options: object }>(
      "select burn_captions, caption_style_id, caption_options from studio.projects where id = $1",
      [projectId],
    );
    expect(r.rows[0]).toEqual({ burn_captions: false, caption_style_id: null, caption_options: {} });
  });

  it("keeps one current voiceover per video and refuses bad states", async () => {
    const v1 = await db.query<{ id: string; intake_status: string }>(
      "insert into studio.voiceovers (project_id, source, original_path) values ($1, 'upload', 'projects/x/voiceover/a.mp3') returning id, intake_status",
      [projectId],
    );
    expect(v1.rows[0]!.intake_status).toBe("checking");
    await expect(
      db.query("insert into studio.voiceovers (project_id, source, original_path) values ($1, 'upload', 'b.mp3')", [projectId]),
    ).rejects.toThrow();
    await expect(
      db.query("insert into studio.voiceovers (project_id, source, original_path, is_current) values ($1, 'decible', 'b.mp3', false)", [projectId]),
    ).rejects.toThrow();
    await expect(db.query("update studio.voiceovers set intake_status = 'maybe' where id = $1", [v1.rows[0]!.id])).rejects.toThrow();
    await db.query("update studio.voiceovers set is_current = false where id = $1", [v1.rows[0]!.id]);
    await db.query("insert into studio.voiceovers (project_id, source, original_path) values ($1, 'upload', 'b.mp3')", [projectId]);
  });

  it("stores transcripts, alignments and chapters, and removes them with the video", async () => {
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>(
      "insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Gone', 'script', 'doodle') returning id",
      [ch.rows[0]!.id],
    );
    const pid = p.rows[0]!.id;
    const v = await db.query<{ id: string }>(
      "insert into studio.voiceovers (project_id, source, original_path) values ($1, 'upload', 'a.mp3') returning id",
      [pid],
    );
    await db.query("insert into studio.transcripts (voiceover_id, words, text) values ($1, '[{\"w\":\"hi\",\"s\":0,\"e\":0.3,\"p\":0.9}]', 'hi')", [v.rows[0]!.id]);
    await db.query("insert into studio.alignments (project_id, voiceover_id, sentences) values ($1, $2, '[]')", [pid, v.rows[0]!.id]);
    await db.query("insert into studio.chapters (project_id, no, title, sentence_index, t0) values ($1, 1, 'Intro', 0, 0)", [pid]);
    await expect(db.query("insert into studio.chapters (project_id, no, title, sentence_index) values ($1, 1, 'Again', 3)", [pid])).rejects.toThrow();
    await db.query("insert into studio.subtitle_texts (project_id, clean_text) values ($1, 'hi')", [pid]);
    await db.query("delete from studio.projects where id = $1", [pid]);
    for (const t of ["voiceovers", "alignments", "chapters", "subtitle_texts"]) {
      const r = await db.query<{ n: number }>(`select count(*)::int as n from studio.${t} where project_id = $1`, [pid]);
      expect(r.rows[0]?.n).toBe(0);
    }
    const tr = await db.query<{ n: number }>("select count(*)::int as n from studio.transcripts where voiceover_id = $1", [v.rows[0]!.id]);
    expect(tr.rows[0]?.n).toBe(0);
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
    const sql = migrationSql(PHASE5)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED_SCHEMAS.has(s))).toEqual([]);
  });
});
