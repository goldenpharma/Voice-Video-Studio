import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";

// Phase 17 task 1: every signed download link the app hands out (browser or worker) logs the file's bytes once.

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95 })) }));

const storage = await import("@/lib/storage");
const { logTransfer, logTransfers } = await import("@/lib/transfer-log");

const FID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const PATH = "projects/11111111-2222-4333-8444-555555555555/final/x.mp4";

beforeEach(() => {
  db = new FakeDb();
  db.rows("media_files").push({ id: FID, path: PATH, bytes: 52_428_800, deleted_at: null, expires_at: new Date(Date.now() + 3600_000).toISOString() });
});

describe("transfer log", () => {
  it("a browser download link logs the file's bytes once, with who asked", async () => {
    const link = await storage.createDownloadUrl(FID, "m1");
    expect(link?.url).toContain(PATH);
    expect(db.rows("transfer_log")).toHaveLength(1);
    expect(db.rows("transfer_log")[0]).toMatchObject({ media_file_id: FID, bytes: 52_428_800, who: "browser", member_id: "m1" });
    await storage.createDownloadUrl(FID, "m1");
    expect(db.rows("transfer_log")).toHaveLength(2); // one row per link issued
  });

  it("a deleted file issues no link and logs nothing", async () => {
    db.rows("media_files")[0]!.deleted_at = new Date().toISOString();
    expect(await storage.createDownloadUrl(FID)).toBeNull();
    expect(db.rows("transfer_log")).toHaveLength(0);
  });

  it("a worker link found by path reads the size from the file record", async () => {
    await logTransfer({ who: "worker", path: PATH, jobId: "j1" });
    expect(db.rows("transfer_log")[0]).toMatchObject({ media_file_id: FID, bytes: 52_428_800, who: "worker", job_id: "j1" });
  });

  it("never throws when the log cannot be written", async () => {
    db.failOn = (t) => t === "transfer_log";
    await expect(logTransfer({ who: "browser", path: PATH })).resolves.toBeUndefined();
    db.failOn = undefined;
    await expect(logTransfer({ who: "browser", path: "projects/none/x.mp4" })).resolves.toBeUndefined();
    expect(db.rows("transfer_log")[0]).toMatchObject({ media_file_id: null, bytes: 0 });
  });

  it("a page of preview links is logged in one insert with sizes already known (no lookups)", async () => {
    let inserts = 0;
    const from = db.from.bind(db);
    db.from = ((t: string) => {
      const q = from(t);
      if (t === "transfer_log") {
        const ins = q.insert.bind(q);
        q.insert = ((rows: unknown) => {
          inserts++;
          return ins(rows as never);
        }) as typeof q.insert;
      }
      if (t === "media_files") throw new Error("no lookup expected");
      return q;
    }) as typeof db.from;
    await logTransfers([
      { who: "browser", mediaFileId: "f1", bytes: 100 },
      { who: "browser", mediaFileId: "f2", bytes: 200 },
      { who: "browser", mediaFileId: "f3", bytes: null },
    ]);
    expect(inserts).toBe(1);
    expect(db.rows("transfer_log").map((r) => r.bytes)).toEqual([100, 200, 0]);
    await logTransfers([]);
    expect(inserts).toBe(1);
  });
});
