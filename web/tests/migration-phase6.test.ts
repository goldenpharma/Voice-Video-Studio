import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

const FILES = [
  "20261209000200_studio_channels_projects.sql",
  "20261209000300_studio_jobs.sql",
  "20261209000400_studio_voice.sql",
  "20261209000500_studio_alignment.sql",
];
const PHASE6 = "20261209000600_studio_research.sql";
const ALLOWED_SCHEMAS = new Set(["studio", "pg_catalog", "extensions"]);
const TABLES = ["competitor_videos", "fact_items", "project_titles", "research_runs", "research_sessions"];

describe("phase 6 migration", () => {
  let db: PGlite;
  let channelId: string;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE6]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    channelId = ch.rows[0]!.id;
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'research', 'doodle') returning id", [channelId]);
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error and seeds the Claude settings once", async () => {
    await db.query("update studio.settings set value = '\"claude-opus-4-1\"' where key = 'claude_model'");
    await expect(db.exec(migrationSql(PHASE6))).resolves.toBeDefined();
    const r = await db.query<{ key: string; value: unknown }>(
      "select key, value from studio.settings where key in ('claude_model','claude_price_in_usd_per_mtok','claude_price_out_usd_per_mtok','claude_search_usd_per_1000','youtube_quota_today') order by key",
    );
    expect(Object.fromEntries(r.rows.map((x) => [x.key, x.value]))).toEqual({
      claude_model: "claude-opus-4-1",
      claude_price_in_usd_per_mtok: 3,
      claude_price_out_usd_per_mtok: 15,
      claude_search_usd_per_1000: 10,
      youtube_quota_today: { day: "", used: 0 },
    });
  });

  it("gives every channel the owner's competitor picking rules", async () => {
    const r = await db.query<{ competitor_rules: Record<string, unknown> }>("select competitor_rules from studio.channels");
    expect(r.rows).toHaveLength(5);
    for (const row of r.rows) expect(row.competitor_rules).toEqual({ faceless_only: true, max_channel_age_months: 15, english_us_only: true, face_channels: [] });
  });

  it("keeps one row per video per session and refuses bad kinds and states", async () => {
    const s = await db.query<{ id: string }>("insert into studio.research_sessions (channel_id, topic) values ($1, 'dead phones') returning id", [channelId]);
    const sid = s.rows[0]!.id;
    await db.query("insert into studio.competitor_videos (channel_id, session_id, youtube_video_id, title) values ($1, $2, 'abc', 'A')", [channelId, sid]);
    await expect(db.query("insert into studio.competitor_videos (channel_id, session_id, youtube_video_id) values ($1, $2, 'abc')", [channelId, sid])).rejects.toThrow();
    await expect(db.query("insert into studio.competitor_videos (channel_id, session_id, youtube_video_id, transcript_source) values ($1, $2, 'x', 'robot')", [channelId, sid])).rejects.toThrow();
    await expect(db.query("insert into studio.research_runs (session_id, kind) values ($1, 'poem')", [sid])).rejects.toThrow();
    await db.query("insert into studio.research_runs (session_id, kind, input) values ($1, 'search', '{\"topic\":\"dead phones\"}')", [sid]);
    await expect(db.query("insert into studio.fact_items (project_id, claim, status) values ($1, 'x', 'maybe')", [projectId])).rejects.toThrow();
    const f = await db.query<{ status: string; applied: boolean; rerecord_needed: boolean }>(
      "insert into studio.fact_items (project_id, claim) values ($1, 'The phone sold 2 million units.') returning status, applied, rerecord_needed",
      [projectId],
    );
    expect(f.rows[0]).toEqual({ status: "unchecked", applied: false, rerecord_needed: false });
  });

  it("keeps three title slots per video", async () => {
    for (const slot of ["A", "B", "C"]) await db.query("insert into studio.project_titles (project_id, slot, title) values ($1, $2, 'T')", [projectId, slot]);
    await expect(db.query("insert into studio.project_titles (project_id, slot, title) values ($1, 'D', 'T')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.project_titles (project_id, slot, title) values ($1, 'A', 'again')", [projectId])).rejects.toThrow();
  });

  it("removes a video's facts and titles with it, and keeps the research session", async () => {
    const s = await db.query<{ id: string }>("insert into studio.research_sessions (channel_id, project_id, topic) values ($1, $2, 't') returning id", [channelId, projectId]);
    await db.query("delete from studio.projects where id = $1", [projectId]);
    for (const t of ["fact_items", "project_titles"]) {
      const r = await db.query<{ n: number }>(`select count(*)::int as n from studio.${t} where project_id = $1`, [projectId]);
      expect(r.rows[0]?.n).toBe(0);
    }
    const kept = await db.query<{ project_id: string | null }>("select project_id from studio.research_sessions where id = $1", [s.rows[0]!.id]);
    expect(kept.rows[0]?.project_id).toBeNull();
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
    const sql = migrationSql(PHASE6)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED_SCHEMAS.has(s))).toEqual([]);
  });
});
