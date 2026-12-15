import { describe, expect, it, vi } from "vitest";
import { runPurge, type PurgeDeps } from "@/lib/purge-core";
import { purgeDepsFromDb } from "@/lib/purge";
import { wrapStudioClient, type AnyStudioClient } from "@/lib/supabase/service";
import { bearerMatches } from "@/lib/bearer";

type Row = { id: string; path: string; kind: string; project_id: string | null; downloaded_at: string | null; expires_at: string | null; deleted_at: string | null };
type RowIn = Pick<Row, "id" | "path" | "expires_at" | "deleted_at"> & Partial<Row>;

/** Two buckets in memory; the cleaner only ever gets the studio one. */
function world(nowIso: string) {
  const clock = { now: new Date(nowIso) };
  const buckets: Record<string, Map<string, string>> = { "studio-media": new Map(), "golden-pharma": new Map() };
  const rows: Row[] = [];
  /** Finished full videos (project → video path) and current voiceover audio (path → project). */
  const finished = new Map<string, string>();
  const voicePaths = new Map<string, string>();
  const studio = buckets["studio-media"]!;
  const add = (r: RowIn) => rows.push({ kind: "tool_file", project_id: null, downloaded_at: null, ...r });
  const deps: PurgeDeps = {
    now: () => clock.now,
    async listExpired(iso, limit) {
      return rows.filter((r) => !r.deleted_at && r.expires_at && new Date(r.expires_at) <= new Date(iso)).slice(0, limit);
    },
    async removeObjects(paths) {
      for (const p of paths) studio.delete(p);
    },
    async markDeleted(ids, iso) {
      for (const r of rows) if (ids.includes(r.id)) r.deleted_at = iso;
    },
    async listAllObjects() {
      return [...studio.entries()].map(([path, createdAt]) => ({ path, createdAt }));
    },
    async knownPaths(paths) {
      return new Set(rows.filter((r) => paths.includes(r.path)).map((r) => r.path));
    },
    async holdContext() {
      return { finishedProjects: new Set(finished.keys()), latestVideos: new Set(finished.values()), voicePaths };
    },
    async extendExpiry(ids, untilIso) {
      for (const r of rows) if (ids.includes(r.id)) r.expires_at = untilIso;
    },
  };
  return { clock, buckets, rows, add, finished, voicePaths, studio, deps };
}

describe("hourly cleaner", () => {
  it("deletes only expired files, in batches of 100, and marks them", async () => {
    const w = world("2026-12-09T00:00:00Z");
    for (let i = 0; i < 250; i++) {
      const path = `tools/x/${i}.mp4`;
      w.studio.set(path, "2026-12-08T00:00:00Z");
      w.add({ id: `r${i}`, path, expires_at: "2026-12-09T00:00:00Z", deleted_at: null });
    }
    w.studio.set("tools/x/fresh.mp4", "2026-12-08T23:00:00Z");
    w.add({ id: "fresh", path: "tools/x/fresh.mp4", expires_at: "2026-12-09T23:00:00Z", deleted_at: null });
    w.studio.set("voices/own/sample.wav", "2026-11-01T00:00:00Z");
    w.add({ id: "keep", path: "voices/own/sample.wav", expires_at: null, deleted_at: null });
    w.buckets["golden-pharma"]!.set("tools/x/1.mp4", "2020-01-01T00:00:00Z");

    const listSpy = vi.spyOn(w.deps, "listExpired");
    const r = await runPurge(w.deps);
    expect(r).toEqual({ expiredDeleted: 250, orphansDeleted: 0, failedBatches: 0, held: 0 });
    expect(listSpy).toHaveBeenCalledTimes(3);
    expect(w.studio.has("tools/x/fresh.mp4")).toBe(true);
    expect(w.studio.has("voices/own/sample.wav")).toBe(true);
    expect(w.rows.filter((x) => x.deleted_at).length).toBe(250);
    expect(w.buckets["golden-pharma"]!.size).toBe(1);
  });

  it("removes objects with no record only when older than 25 hours", async () => {
    const w = world("2026-12-09T12:00:00Z");
    w.studio.set("tools/x/orphan-old.mp4", "2026-12-08T10:00:00Z"); // 26 h
    w.studio.set("tools/x/orphan-new.mp4", "2026-12-08T13:00:00Z"); // 23 h — upload may still be registering
    const r = await runPurge(w.deps);
    expect(r.orphansDeleted).toBe(1);
    expect([...w.studio.keys()]).toEqual(["tools/x/orphan-new.mp4"]);

    w.clock.now = new Date("2026-12-09T15:00:00Z"); // fake clock moves on
    expect((await runPurge(w.deps)).orphansDeleted).toBe(1);
    expect(w.studio.size).toBe(0);
  });

  it("stops (no loop) when a delete fails", async () => {
    const w = world("2026-12-09T00:00:00Z");
    w.add({ id: "a", path: "tools/x/a.mp4", expires_at: "2026-12-08T00:00:00Z", deleted_at: null });
    w.deps.removeObjects = vi.fn(async () => {
      throw new Error("down");
    });
    const r = await runPurge(w.deps);
    expect(r).toMatchObject({ expiredDeleted: 0, failedBatches: 1 });
    expect(w.deps.removeObjects).toHaveBeenCalledTimes(1);
    expect(w.rows[0]!.deleted_at).toBeNull();
  });

  it("the real wiring only ever opens the studio-media bucket", async () => {
    const opened: string[] = [];
    const result = { data: [] as unknown[], error: null };
    const chain: unknown = new Proxy(() => {}, {
      get: (_t, prop) => (prop === "then" ? (res: (v: unknown) => void) => res(result) : () => chain),
    });
    const fakeBucket = {
      list: vi.fn(async (prefix: string) =>
        prefix === ""
          ? { data: [{ name: "tools", id: null }], error: null }
          : prefix === "tools"
            ? { data: [{ name: "old.mp4", id: "o1", created_at: "2026-01-01T00:00:00Z" }], error: null }
            : { data: [], error: null },
      ),
      remove: vi.fn(async () => ({ data: [], error: null })),
    };
    const client = {
      from: vi.fn(() => chain),
      rpc: vi.fn(),
      storage: {
        from: vi.fn((b: string) => {
          opened.push(b);
          return fakeBucket;
        }),
      },
      auth: { admin: {} },
    } as unknown as AnyStudioClient;
    const deps = purgeDepsFromDb(wrapStudioClient(client), () => new Date("2026-12-09T00:00:00Z"));
    const r = await runPurge(deps);
    expect(r.orphansDeleted).toBe(1);
    expect(fakeBucket.remove).toHaveBeenCalledWith(["tools/old.mp4"]);
    expect(new Set(opened)).toEqual(new Set(["studio-media"]));
  });
});

describe("cron auth", () => {
  it("needs the exact bearer secret", () => {
    expect(bearerMatches("Bearer abc", "abc")).toBe(true);
    expect(bearerMatches("Bearer abd", "abc")).toBe(false);
    expect(bearerMatches(null, "abc")).toBe(false);
    expect(bearerMatches("Bearer abc", undefined)).toBe(false);
  });
});
