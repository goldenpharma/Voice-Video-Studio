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
];
const PHASE9 = "20261209000900_studio_renders.sql";
const TABLES = ["music_tracks", "qc_ticks", "renders"];
const ALLOWED = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 9 migration", () => {
  let db: PGlite;
  let projectId: string;
  let ownerId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE9]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'doodle') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
    const m = await db.query<{ id: string }>("select id from studio.members limit 1");
    ownerId = m.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE9))).resolves.toBeDefined();
  });

  it("gives projects the sound defaults: effects on at -20 dB, music off, 20 dB under, 2 s in, 3 s out, loop on", async () => {
    const r = await db.query("select sfx_enabled, sfx_level_db, music_enabled, music_track_id, music_under_voice_db, music_fade_in::float as fi, music_fade_out::float as fo, music_loop from studio.projects where id = $1", [projectId]);
    expect(r.rows[0]).toEqual({ sfx_enabled: true, sfx_level_db: -20, music_enabled: false, music_track_id: null, music_under_voice_db: -20, fi: 2, fo: 3, music_loop: true });
    await expect(db.query("update studio.projects set music_under_voice_db = -10 where id = $1", [projectId])).rejects.toThrow();
    await expect(db.query("update studio.projects set sfx_level_db = -5 where id = $1", [projectId])).rejects.toThrow();
  });

  it("keeps render kinds and states to the allowed values", async () => {
    const r = await db.query<{ status: string }>("insert into studio.renders (project_id, kind) values ($1, 'sample') returning status", [projectId]);
    expect(r.rows[0]!.status).toBe("building");
    await expect(db.query("insert into studio.renders (project_id, kind) values ($1, 'trailer')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.renders (project_id, kind, status) values ($1, 'full', 'maybe')", [projectId])).rejects.toThrow();
  });

  it("needs the rights tick for an uploaded track, and not for an AI-made one", async () => {
    await expect(db.query("insert into studio.music_tracks (project_id, source, title) values ($1, 'upload', 'Song')", [projectId])).rejects.toThrow();
    const up = await db.query<{ id: string }>("insert into studio.music_tracks (project_id, source, title, rights_confirmed_by, rights_confirmed_at) values ($1, 'upload', 'Song', $2, now()) returning id", [projectId, ownerId]);
    await db.query("insert into studio.music_tracks (project_id, source, provider, prompt, cost_inr) values ($1, 'ai', 'elevenlabs', 'soft piano', 4.75)", [projectId]);
    await db.query("update studio.projects set music_track_id = $1, music_enabled = true where id = $2", [up.rows[0]!.id, projectId]);
    await db.query("delete from studio.music_tracks where id = $1", [up.rows[0]!.id]);
    const p = await db.query<{ music_track_id: string | null }>("select music_track_id from studio.projects where id = $1", [projectId]);
    expect(p.rows[0]!.music_track_id).toBeNull();
  });

  it("keeps one tick per render and key; overrides need a reason of 3+ characters", async () => {
    const r = await db.query<{ id: string }>("insert into studio.renders (project_id, kind) values ($1, 'full') returning id", [projectId]);
    const id = r.rows[0]!.id;
    await db.query("insert into studio.qc_ticks (render_id, key, ticked_by) values ($1, 'played_once', $2)", [id, ownerId]);
    await expect(db.query("insert into studio.qc_ticks (render_id, key, ticked_by) values ($1, 'played_once', $2)", [id, ownerId])).rejects.toThrow();
    await expect(db.query("insert into studio.qc_ticks (render_id, key, override_reason) values ($1, 'loudness', 'x')", [id])).rejects.toThrow();
  });

  it("seeds the ElevenLabs Music price on the paid meter", async () => {
    const r = await db.query<{ price_usd: string; meter: string; unit_label: string }>("select price_usd::text, meter, unit_label from studio.price_table where key = 'elevenlabs.music'");
    expect(r.rows[0]).toEqual({ price_usd: "0.50", meter: "paid", unit_label: "minute" });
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
    const sql = migrationSql(PHASE9)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });
});
