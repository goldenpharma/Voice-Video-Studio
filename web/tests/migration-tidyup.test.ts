import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

// Tidy-up migration: one Modal overflow charge per IST day (rule 4).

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
  "20261209001600_studio_uploads.sql",
  "20261209001700_studio_usage.sql",
];
const TIDY = "20261209001800_studio_tidyup.sql";

const overflow = (at: string, status = "final") =>
  `insert into studio.cost_ledger (meter, provider, action, amount_inr, status, created_at) values ('paid', 'modal', 'modal.overflow', 10, '${status}', '${at}')`;

describe("tidy-up migration", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...FILES, TIDY]) await db.exec(migrationSql(f));
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error and only names the studio schema", async () => {
    await expect(db.exec(migrationSql(TIDY))).resolves.toBeDefined();
    const sql = migrationSql(TIDY).replace(/--.*$/gm, "").replace(/'[^']*'/g, "''"); // names inside quotes are values
    const schemas = [...sql.matchAll(/\b([a-z_]+)\.[a-z_]+\b/g)].map((m) => m[1]);
    expect(new Set(schemas)).toEqual(new Set(["studio"]));
  });

  it("allows one Modal overflow charge per IST day", async () => {
    await db.query(overflow("2026-12-10T10:00:00Z"));
    // 18:00 UTC is 11:30 PM IST, the same IST day.
    await expect(db.query(overflow("2026-12-10T18:00:00Z"))).rejects.toThrow();
    // 19:00 UTC is 12:30 AM IST the next day.
    await db.query(overflow("2026-12-10T19:00:00Z"));
    // A released row does not count; other actions are not limited.
    await db.query(overflow("2026-12-12T10:00:00Z", "released"));
    await db.query(overflow("2026-12-12T11:00:00Z"));
    await db.query("insert into studio.cost_ledger (meter, provider, action, amount_inr, status) values ('paid', 'modal', 'render.full', 1, 'final'), ('paid', 'modal', 'render.full', 1, 'final')");
  });
});
