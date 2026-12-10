import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

// Phase 16 migration: uploads (one per video), the race-safe 6-hour slot claim (rule 11), after-live checks,
// channel notes with the search-first rule, YouTube connections, yt_refresh_<slug> secrets and the audit settings.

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
  "20261209001500_studio_upload_pack.sql",
];
const PHASE16 = "20261209001600_studio_uploads.sql";
const TABLES = ["after_live_checks", "channel_notes", "uploads", "youtube_connections"];

describe("phase 16 migration", () => {
  let db: PGlite;
  let channelId: string;
  let otherChannel: string;
  const projects: string[] = [];
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE16]) await db.exec(migrationSql(f));
    channelId = (await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'")).rows[0]!.id;
    otherChannel = (await db.query<{ id: string }>("select id from studio.channels where slug = 'golden-pharma'")).rows[0]!.id;
    for (let i = 0; i < 3; i++) {
      const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, $2, 'script', 'doodle') returning id", [i === 2 ? otherChannel : channelId, `P${i}`]);
      projects.push(p.rows[0]!.id);
    }
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(PHASE16))).resolves.toBeDefined();
  });

  it("allows one sealed YouTube sign-in per channel slug, and still refuses other secret names", async () => {
    await db.query("insert into studio.secrets (name, ciphertext, iv, auth_tag, last4) values ('yt_refresh_handset-graveyard', '\\x00', '\\x00', '\\x00', '')");
    await expect(db.query("insert into studio.secrets (name, ciphertext, iv, auth_tag, last4) values ('stolen_key', '\\x00', '\\x00', '\\x00', '')")).rejects.toThrow();
    await expect(db.query("insert into studio.secrets (name, ciphertext, iv, auth_tag, last4) values ('yt_refresh_../x', '\\x00', '\\x00', '\\x00', '')")).rejects.toThrow();
  });

  it("claims a slot, and refuses another video on the same channel less than 6 hours away (other channels are free)", async () => {
    const claim = (p: string, ch: string, at: string, busy: string[] = []) =>
      db.query<{ id: string }>("select studio.claim_publish_slot($1, $2, $3, 'handoff', 'approved_handoff', array['a','b'], null, $4::timestamptz[]) as id", [p, ch, at, busy]);
    const a = await claim(projects[0]!, channelId, "2026-12-11T18:30:00Z");
    expect(a.rows[0]!.id).toMatch(/[0-9a-f-]{36}/);
    await expect(claim(projects[1]!, channelId, "2026-12-11T23:00:00Z")).rejects.toThrow(/slot_clash/);
    await expect(claim(projects[2]!, otherChannel, "2026-12-11T18:30:00Z")).resolves.toBeDefined();
    await expect(claim(projects[1]!, channelId, "2026-12-12T00:30:00Z")).resolves.toBeDefined();
    // The same video can move its own time; YouTube's busy times also count.
    await expect(claim(projects[0]!, channelId, "2026-12-11T18:00:00Z")).resolves.toBeDefined();
    await expect(claim(projects[0]!, channelId, "2026-12-15T00:00:00Z", ["2026-12-15T03:00:00Z"])).rejects.toThrow(/slot_clash/);
    const rows = await db.query<{ n: number }>("select count(*)::int as n from studio.uploads");
    expect(rows.rows[0]!.n).toBe(3);
    await expect(db.query("update studio.uploads set status = 'lost' where project_id = $1", [projects[0]])).rejects.toThrow();
    await expect(db.query("update studio.uploads set summary_lines = array['1','2','3','4','5','6','7','8','9','10','11'] where project_id = $1", [projects[0]])).rejects.toThrow();
  });

  it("after-live checks use the four keys; a next-topic idea needs a search run", async () => {
    const u = (await db.query<{ id: string }>("select id from studio.uploads limit 1")).rows[0]!.id;
    await db.query("insert into studio.after_live_checks (upload_id, key, ok) values ($1, 'ab_test', true)", [u]);
    await expect(db.query("insert into studio.after_live_checks (upload_id, key) values ($1, 'views')", [u])).rejects.toThrow();
    await expect(db.query("insert into studio.channel_notes (channel_id, next_topic) values ($1, 'Dead pagers')", [channelId])).rejects.toThrow();
    await expect(
      db.query("insert into studio.channel_notes (channel_id, next_topic, next_topic_search_run_id) values ($1, 'Dead pagers', gen_random_uuid())", [channelId]),
    ).resolves.toBeDefined();
  });

  it("adds the audit settings rows", async () => {
    const r = await db.query<{ key: string }>("select key from studio.settings where key like 'audit_approved%' order by key");
    expect(r.rows.map((x) => x.key)).toEqual(["audit_approved", "audit_approved_at", "audit_approved_by"]);
  });

  it("turns RLS on for every new table and names no other schema", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'studio' and c.relname = any($1) and c.relkind = 'r' order by 1`,
      [TABLES],
    );
    expect(r.rows.map((x) => x.relname)).toEqual(TABLES);
    expect(r.rows.every((x) => x.relrowsecurity)).toBe(true);
    const sql = migrationSql(PHASE16).replace(/--.*$/gm, "");
    const schemas = [...sql.matchAll(/\b([a-z_]+)\.[a-z_]+/g)].map((m) => m[1]).filter((s) => !["u", "excluded"].includes(s!));
    expect(new Set(schemas)).toEqual(new Set(["studio"]));
  });
});
