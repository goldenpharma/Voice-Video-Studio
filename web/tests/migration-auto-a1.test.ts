import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";
import { createBudget, parseVideoCap, videoCapMessage, type BudgetBackend } from "@/lib/budget-core";

// Auto video A1: runs, events, notifications, the per-video cap in reserve_spend and the alert link secret name.

const EARLIER = [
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
  "20261209001800_studio_tidyup.sql",
  "20261211000100_studio_sarvam_v3_claude_default.sql",
  "20261211000200_studio_sarvam_price_v3.sql",
  "20261215000100_studio_google_tamil_voices.sql",
  "20261215000200_studio_saved_images.sql",
  "20261215000300_studio_keep_until_downloaded.sql",
];
const A1 = "20261215000400_studio_auto_runs.sql";

function pgBackend(pg: PGlite): BudgetBackend {
  return {
    async reserve(a) {
      try {
        const r = await pg.query<{ id: string }>("select studio.reserve_spend($1,$2,$3,$4,$5,$6,$7) as id", [a.p_meter, a.p_provider, a.p_action, a.p_amount_inr, a.p_amount_usd, a.p_project, a.p_user]);
        return { id: r.rows[0]!.id };
      } catch (e) {
        return { error: { message: (e as Error).message } };
      }
    },
    async updateRow() {
      return 0;
    },
  };
}

describe("auto video A1 migration", () => {
  let db: PGlite;
  let channelId: string;
  let projectId: string;
  let otherProject: string;

  beforeAll(async () => {
    db = await freshDb();
    for (const f of [...EARLIER, A1]) await db.exec(migrationSql(f));
    channelId = (await db.query<{ id: string }>("select id from studio.channels limit 1")).rows[0]!.id;
    projectId = (await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'A', 'script', 'doodle') returning id", [channelId])).rows[0]!.id;
    otherProject = (await db.query<{ id: string }>("insert into studio.projects (channel_id, title, start_mode, look) values ($1, 'B', 'script', 'doodle') returning id", [channelId])).rows[0]!.id;
  }, 120_000);
  afterAll(async () => db.close());
  beforeEach(async () => {
    await db.exec("delete from studio.cost_ledger; delete from studio.auto_runs; update studio.settings set value = '500' where key = 'per_video_cap_inr'; update studio.settings set value = '1000' where key = 'budget_cap_inr';");
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql(A1))).resolves.toBeDefined();
  });

  it("only names the studio schema", () => {
    const sql = migrationSql(A1).replace(/--.*$/gm, "");
    const schemas = [...sql.matchAll(/\b([a-z_]+)\.[a-z_]+\b/g)].map((m) => m[1]).filter((s) => s!.length > 1); // one-letter table aliases (l.amount_inr) are not schemas
    expect(new Set(schemas)).toEqual(new Set(["studio"]));
  });

  it("adds the per-video cap setting at ₹500 and allows the alert link secret", async () => {
    const r = await db.query<{ v: string }>("select value #>> '{}' as v from studio.settings where key = 'per_video_cap_inr'");
    expect(r.rows[0]!.v).toBe("500");
    await expect(db.query("insert into studio.secrets (name, ciphertext, iv, auth_tag, last4) values ('notify_webhook_url', '\\x00', '\\x00', '\\x00', 'abcd')")).resolves.toBeDefined();
    await expect(db.query("insert into studio.secrets (name, ciphertext, iv, auth_tag, last4) values ('not_a_key', '\\x00', '\\x00', '\\x00', 'abcd')")).rejects.toThrow();
  });

  it("checks run status, attempt and event kind", async () => {
    await expect(db.query("insert into studio.auto_runs (project_id, prompt, status) values ($1, 'x', 'flying')", [projectId])).rejects.toThrow();
    await expect(db.query("insert into studio.auto_runs (project_id, prompt, stage_attempt) values ($1, 'x', 4)", [projectId])).rejects.toThrow();
    const run = (await db.query<{ id: string }>("insert into studio.auto_runs (project_id, prompt) values ($1, 'x') returning id", [projectId])).rows[0]!.id;
    await db.query("insert into studio.auto_run_events (run_id, stage, kind, message) values ($1, 'script', 'start', 'Started')", [run]);
    await expect(db.query("insert into studio.auto_run_events (run_id, kind) values ($1, 'explode')", [run])).rejects.toThrow();
    await db.query("insert into studio.notifications (kind, title, run_id) values ('run_failed', 'Stopped', $1)", [run]);
    await expect(db.query("insert into studio.notifications (kind, title) values ('party', 'x')")).rejects.toThrow();
  });

  it("refuses spend that would take one video over its ₹500 cap (paid + Claude together)", async () => {
    const b = createBudget(pgBackend(db));
    expect((await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 300, projectId })).ok).toBe(true);
    expect((await b.reserveSpend({ meter: "claude", provider: "x", action: "a", amountInr: 150, projectId })).ok).toBe(true);
    const over = await b.reserveSpend({ meter: "claude", provider: "x", action: "a", amountInr: 60, projectId });
    expect(over).toMatchObject({ ok: false, reason: "cap_reached", videoCap: { spentInr: 450, capInr: 500 } });
    if (!over.ok) expect(over.message).toBe("This video would go over its ₹500 limit (spent ₹450). Raise the limit in Settings or stop here.");
    // exactly up to the cap is fine; another video and the worker meter are not affected
    expect((await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 50, projectId })).ok).toBe(true);
    expect((await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 400, projectId: otherProject })).ok).toBe(true);
    expect((await b.reserveSpend({ meter: "modal", provider: "modal", action: "a", amountInr: 50, projectId })).ok).toBe(true);
    // without a project only the monthly cap applies
    expect((await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 100 })).ok).toBe(true);
  });

  it("uses the auto run's own cap when the video has a run", async () => {
    await db.query("insert into studio.auto_runs (project_id, prompt, cap_inr) values ($1, 'x', 100)", [projectId]);
    const b = createBudget(pgBackend(db));
    expect((await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 90, projectId })).ok).toBe(true);
    expect(await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 20, projectId })).toMatchObject({ ok: false, videoCap: { capInr: 100 } });
  });

  it("keeps the monthly cap check first", async () => {
    await db.exec("update studio.settings set value = '100' where key = 'budget_cap_inr'");
    const b = createBudget(pgBackend(db));
    const r = await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 150, projectId });
    expect(r).toMatchObject({ ok: false, reason: "cap_reached" });
    expect(r.ok === false && r.videoCap).toBeFalsy();
  });
});

describe("per-video cap message", () => {
  it("reads the database refusal and words it plainly", () => {
    expect(parseVideoCap("video_cap_reached spent=1250.5 cap=2000")).toEqual({ spentInr: 1250.5, capInr: 2000 });
    expect(parseVideoCap("cap_reached")).toBeNull();
    expect(videoCapMessage(1250.5, 2000)).toBe("This video would go over its ₹2,000 limit (spent ₹1,251). Raise the limit in Settings or stop here.");
  });
});
