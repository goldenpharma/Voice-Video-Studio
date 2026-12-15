import { describe, expect, it } from "vitest";
import { rowsByPath, PATH_BATCH } from "@/lib/media-lookup";

describe("rowsByPath", () => {
  it("asks in small batches so a big project's lookup never fails", async () => {
    const paths = Array.from({ length: 388 }, (_, i) => `projects/p/asset_original/${i}.png`);
    const calls: number[] = [];
    const rows = await rowsByPath(paths, async (batch) => {
      calls.push(batch.length);
      return { data: batch.map((path) => ({ path })), error: null };
    });
    expect(rows).toHaveLength(388);
    expect(Math.max(...calls)).toBeLessThanOrEqual(PATH_BATCH);
  });
  it("drops empty and repeated paths and skips the call when nothing is asked", async () => {
    let n = 0;
    expect(await rowsByPath([null, "", undefined], async () => ((n += 1), { data: [], error: null }))).toEqual([]);
    expect(n).toBe(0);
    await rowsByPath(["a", "a", "b"], async (batch) => (expect(batch).toEqual(["a", "b"]), { data: [], error: null }));
  });
  it("throws instead of treating a failed lookup as 'file deleted'", async () => {
    await expect(rowsByPath(["a"], async () => ({ data: null, error: { message: "URI too long" } }))).rejects.toThrow();
  });
});
