import { describe, expect, it, vi } from "vitest";
import { assertStudioTable, wrapStudioClient, STUDIO_BUCKET } from "@/lib/supabase/service";
import type { AnyStudioClient } from "@/lib/supabase/service";

describe("service client guard", () => {
  it("accepts plain studio table names", () => {
    expect(assertStudioTable("members")).toBe("members");
    expect(assertStudioTable("cost_ledger")).toBe("cost_ledger");
  });

  it.each(["public.orders", "auth.users", "studio.members", '"public"."x"', "Members", "", "a b", "x;drop"])(
    "refuses %s",
    (name) => {
      expect(() => assertStudioTable(name)).toThrow();
    },
  );

  it("never reaches the underlying client with a schema-prefixed name, and storage is pinned to studio-media", () => {
    const from = vi.fn();
    const storageFrom = vi.fn();
    const fake = { from, rpc: vi.fn(), storage: { from: storageFrom }, auth: { admin: {} } } as unknown as AnyStudioClient;
    const db = wrapStudioClient(fake);
    expect(() => db.from("public.orders")).toThrow();
    expect(from).not.toHaveBeenCalled();
    db.from("members");
    expect(from).toHaveBeenCalledWith("members");
    db.bucket();
    expect(storageFrom).toHaveBeenCalledWith(STUDIO_BUCKET);
    expect(STUDIO_BUCKET).toBe("studio-media");
  });
});
