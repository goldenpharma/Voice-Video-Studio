import { describe, expect, it } from "vitest";
import { saveProblem, SAVED_IMAGES_LIMIT } from "@/lib/assets-core";

const photo = { kind: "photo", fetch_state: "ready", gate: "pass" };

describe("saveProblem (Saved images)", () => {
  it("lets a checked photo with its file still here be saved", () => {
    expect(saveProblem(photo, true, 0)).toBeNull();
    expect(saveProblem({ ...photo, gate: "small_only" }, true, 10)).toBeNull();
  });
  it("refuses recordings, blurry or unchecked photos, and deleted files", () => {
    expect(saveProblem({ ...photo, kind: "recording" }, true, 0)).toMatch(/Only photos/);
    expect(saveProblem({ ...photo, gate: "reject" }, true, 0)).toMatch(/too blurry/);
    expect(saveProblem({ ...photo, fetch_state: "fetching" }, true, 0)).toMatch(/still being checked/);
    expect(saveProblem(photo, false, 0)).toMatch(/already deleted/);
  });
  it("stops at the 500-photo limit and says so", () => {
    expect(SAVED_IMAGES_LIMIT).toBe(500);
    expect(saveProblem(photo, true, 499)).toBeNull();
    expect(saveProblem(photo, true, 500)).toMatch(/full \(500 photos\)/);
  });
});
