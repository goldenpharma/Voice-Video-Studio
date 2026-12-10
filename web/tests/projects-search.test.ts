import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { likePattern } from "@/lib/projects-core";

let db: FakeDb;
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/auth", () => ({
  requireMember: vi.fn(async () => ({ id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" })),
}));

const { searchProjectsAction } = await import("@/app/(app)/projects/actions");

beforeEach(() => {
  db = new FakeDb();
  db.rows("channels").push({ id: "c1", name: "Handset Graveyard", sort: 1 });
  const row = (title: string, archived: string | null, updated: string) => ({ id: crypto.randomUUID(), title, channel_id: "c1", status: "draft", archived_at: archived, updated_at: updated });
  db.rows("projects").push(
    row("Every DEAD pager explained", null, "2026-12-09T01:00:00Z"),
    row("Pager 100% failure", null, "2026-12-09T02:00:00Z"),
    row("Old pager video", "2026-12-08T00:00:00Z", "2026-12-09T03:00:00Z"),
    row("Phones of 2003", null, "2026-12-09T04:00:00Z"),
  );
});

describe("sidebar search", () => {
  it("finds titles containing the words, newest first, archived left out", async () => {
    const r = await searchProjectsAction("PAGER");
    expect(r.ok && r.data!.map((h) => h.title)).toEqual(["Pager 100% failure", "Every DEAD pager explained"]);
    expect(r.ok && r.data![0]).toMatchObject({ channel: "Handset Graveyard", status: "Draft" });
  });

  it("treats % and _ as plain characters", async () => {
    expect(likePattern("100%_x")).toBe("%100\\%\\_x%");
    const r = await searchProjectsAction("100%");
    expect(r.ok && r.data!.map((h) => h.title)).toEqual(["Pager 100% failure"]);
  });

  it("returns nothing for an empty box", async () => {
    expect(await searchProjectsAction("   ")).toEqual({ ok: true, data: [] });
  });
});
