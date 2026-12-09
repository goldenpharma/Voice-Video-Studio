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
];
const PHASE11 = "20261209001100_studio_ai_media.sql";
const TABLES = ["ai_generations", "style_presets"];
const ALLOWED = new Set(["studio", "pg_catalog", "extensions"]);

describe("phase 11 migration", () => {
  let db: PGlite;
  let projectId: string;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, PHASE11]) await db.exec(migrationSql(f));
    const ch = await db.query<{ id: string }>("select id from studio.channels where slug = 'handset-graveyard'");
    const p = await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'Test', 'script', 'painted') returning id", [ch.rows[0]!.id]);
    projectId = p.rows[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error and keeps eleven presets", async () => {
    await expect(db.exec(migrationSql(PHASE11))).resolves.toBeDefined();
    const r = await db.query<{ slug: string; name: string; wording: string; seed_wording: string }>("select slug, name, wording, seed_wording from studio.style_presets order by sort");
    expect(r.rows).toHaveLength(11);
    expect(r.rows[0]!.slug).toBe("paper-marker");
    expect(r.rows[6]!.name).toBe("Explorer's Notebook");
    for (const row of r.rows) {
      expect(row.wording).toBe(row.seed_wording);
      // Rule 1 (current): no wording about people, faces or animals.
      expect(row.wording).not.toMatch(/\b(no people|no faces?|no humans?|no animals?|faceless|without people)\b/i);
    }
  });

  it("seeds the settings and the two RunPod prices on the paid meter", async () => {
    const s = await db.query<{ key: string; value: unknown }>("select key, value from studio.settings where key in ('ai_clip_attempts_per_video', 'runpod_image_endpoint', 'runpod_t2v_endpoint', 'runpod_i2v_endpoint') order by key");
    expect(Object.fromEntries(s.rows.map((r) => [r.key, r.value]))).toEqual({
      ai_clip_attempts_per_video: 3,
      runpod_i2v_endpoint: "wan-2-2-i2v-720",
      runpod_image_endpoint: "black-forest-labs-flux-1-schnell",
      runpod_t2v_endpoint: "wan-2-2-t2v-720",
    });
    const p = await db.query<{ key: string; price_usd: string; meter: string }>("select key, price_usd::text, meter from studio.price_table where key like 'runpod.%' order by key");
    expect(p.rows).toEqual([
      { key: "runpod.image", price_usd: "0.005", meter: "paid" },
      { key: "runpod.video_second", price_usd: "0.06", meter: "paid" },
    ]);
  });

  it("adds uses_ai (off by default) and the painted style to projects", async () => {
    const r = await db.query<{ uses_ai: boolean; painted_style_slug: string | null }>("select uses_ai, painted_style_slug from studio.projects where id = $1", [projectId]);
    expect(r.rows[0]).toEqual({ uses_ai: false, painted_style_slug: null });
  });

  it("generations: kinds and statuses are limited; they go with their project", async () => {
    await db.query("insert into studio.ai_generations (project_id, kind, prompt_member, prompt_sent, status) values ($1, 'picture', 'a lighthouse', 'x, a lighthouse, 16:9', 'queued')", [projectId]);
    await expect(db.query("insert into studio.ai_generations (project_id, kind) values ($1, 'video')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.ai_generations (project_id, kind, status) values ($1, 'clip', 'maybe')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.ai_generations (project_id, kind, cost_inr) values ($1, 'clip', -1)", [projectId])).rejects.toThrow();
    await db.query("delete from studio.projects where id = $1", [projectId]);
    const left = await db.query<{ n: number }>("select count(*)::int as n from studio.ai_generations");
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
    const sql = migrationSql(PHASE11)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'(?:[^']|'')*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    expect(refs.filter((s) => !ALLOWED.has(s))).toEqual([]);
  });
});
