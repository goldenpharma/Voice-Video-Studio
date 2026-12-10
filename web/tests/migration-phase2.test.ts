import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";
import { ALTERED_LABELS, LANGUAGE_LABELS } from "@/lib/channels-core";
import rule10 from "./fixtures/rule10-upload-defaults.json";

const PHASE2 = "20261209000200_studio_channels_projects.sql";
const ALLOWED_SCHEMAS = new Set(["studio", "pg_catalog", "extensions"]);

/** Reads the rule-10 table straight out of CLAUDE.md so the fixture cannot drift from it. */
function rule10FromClaudeMd() {
  const md = readFileSync(path.resolve(__dirname, "../../CLAUDE.md"), "utf8");
  const start = md.indexOf("10. YouTube upload defaults");
  const block = md.slice(start, md.indexOf("11. ", start));
  return block
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && !l.includes("---") && !l.includes("| Channel |"))
    .map((l) => {
      const [channel, language, madeForKids, altered] = l.split("|").slice(1, -1).map((c) => c.trim());
      return { channel, language, madeForKids, altered };
    });
}

describe("phase 2 migration", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
    await db.exec(migrationSql(PHASE2));
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error and keeps five channels", async () => {
    await expect(db.exec(migrationSql(PHASE2))).resolves.toBeDefined();
    const r = await db.query<{ slug: string }>("select slug from studio.channels order by sort");
    expect(r.rows.map((x) => x.slug)).toEqual([
      "handset-graveyard",
      "prompt-to-frame",
      "the-vanishing-road",
      "golden-pharma",
      "computer-world",
    ]);
  });

  it("fixture matches the rule-10 table in CLAUDE.md", () => {
    expect(rule10FromClaudeMd()).toEqual(rule10);
  });

  it("seeds rule-10 upload defaults exactly", async () => {
    const r = await db.query<{ name: string; language: "en-US" | "ta"; made_for_kids: boolean; altered_content: "yes" | "if_ai_narration" }>(
      "select name, language, made_for_kids, altered_content from studio.channels",
    );
    for (const want of rule10) {
      const row = r.rows.find((x) => x.name === want.channel);
      expect(row, want.channel).toBeDefined();
      expect(LANGUAGE_LABELS[row!.language]).toBe(want.language);
      expect(row!.made_for_kids ? "Yes" : "No").toBe(want.madeForKids);
      expect(ALTERED_LABELS[row!.altered_content]).toBe(want.altered);
    }
  });

  it("seeds the Handset Graveyard profile and default schedule time 12:00 AM", async () => {
    const r = await db.query<Record<string, unknown>>("select * from studio.channels where slug = 'handset-graveyard'");
    const hg = r.rows[0]!;
    expect(hg).toMatchObject({
      handle: "@handsetgraveyard",
      youtube_channel_id: "UCSKdlkmKyOKEVj0amwNn83w",
      default_look: "doodle",
      min_length_seconds: 480,
      target_min_seconds: 480,
      target_max_seconds: 720,
      category_id: 28,
      voice_usually_uploaded: true,
      words_per_minute: 179,
      title_max_chars: 90,
      schedule_time_ist: "00:00:00",
    });
    expect(hg.brand_terms).toEqual(["iDEN", "Cingular", "Amp'd"]);
    const seed = hg.seed as Record<string, unknown>;
    expect(seed.title_pattern).toBe(hg.title_pattern);
    expect(seed).not.toHaveProperty("id");
    const ptf = await db.query<{ min_words: number; category_id: number }>(
      "select min_words, category_id from studio.channels where slug = 'prompt-to-frame'",
    );
    expect(ptf.rows[0]).toEqual({ min_words: 2200, category_id: 28 });
  });

  it("makes 13 steps for a project and turns RLS on for every new table", async () => {
    const p = await db.query<{ id: string }>(
      `insert into studio.projects (channel_id, title, start_mode, look)
       select id, 'Test', 'script', 'doodle' from studio.channels where slug = 'handset-graveyard' returning id`,
    );
    const id = p.rows[0]!.id;
    await db.query("select studio.create_project_steps($1)", [id]);
    await db.query("select studio.create_project_steps($1)", [id]);
    const s = await db.query<{ n: number }>("select count(*)::int as n from studio.project_steps where project_id = $1 and state = 'todo'", [id]);
    expect(s.rows[0]?.n).toBe(13);
    const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'studio' and c.relkind = 'r'`,
    );
    expect(rls.rows.length).toBe(12);
    for (const row of rls.rows) expect(row.relrowsecurity).toBe(true);
  });

  it("refuses more than 10 summary lines on an approval", async () => {
    const p = await db.query<{ id: string }>("select id from studio.projects limit 1");
    await expect(
      db.query("insert into studio.approvals (project_id, stop_no, decision, summary_lines) values ($1, 1, 'approved', $2)", [
        p.rows[0]!.id,
        Array.from({ length: 11 }, (_, i) => `line ${i}`),
      ]),
    ).rejects.toThrow();
  });

  it("names no schema other than studio", () => {
    const sql = migrationSql(PHASE2)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    const bad = refs.filter((s) => !ALLOWED_SCHEMAS.has(s) && s !== "c");
    expect(bad).toEqual([]);
  });
});
