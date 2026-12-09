import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { kindsFor, sceneSeconds, validateSpec, type Look } from "@/lib/scenes/schema";

const root = path.resolve(__dirname, "../..");
const fixtures = JSON.parse(readFileSync(path.join(root, "shared/scene-schema/fixtures.json"), "utf8")) as {
  cases: { look: Look; kind: string; spec: unknown; valid: boolean; why?: string }[];
};

describe("scene schema files", () => {
  it("web copies are the same as shared/", () => {
    for (const f of ["common", "doodle", "cards", "maps", "painted"]) {
      const a = JSON.parse(readFileSync(path.join(root, `shared/scene-schema/${f}.json`), "utf8"));
      const b = JSON.parse(readFileSync(path.join(root, `web/src/lib/shared/scene-schema/${f}.json`), "utf8"));
      expect(b).toEqual(a);
    }
    expect(JSON.parse(readFileSync(path.join(root, "web/src/lib/shared/sfx.json"), "utf8"))).toEqual(JSON.parse(readFileSync(path.join(root, "shared/sfx.json"), "utf8")));
  });

  it.each(fixtures.cases.map((c, i) => [i, c] as const))("fixture %i", (_i, c) => {
    const why = validateSpec(c.look, c.kind, c.spec);
    expect(why === null, `${c.look} ${c.kind}: ${why ?? c.why}`).toBe(c.valid);
  });

  it("every look offers its own kinds plus the shared ones", () => {
    expect(kindsFor("doodle")).toEqual(["doodle", "photo_full", "text_card", "timeline", "money_photo", "ai_picture", "ai_clip", "recording"]);
    expect(kindsFor("cards")).toContain("hook");
    expect(kindsFor("maps")).toContain("map_route");
    expect(sceneSeconds("doodle")).toEqual({ min: 1.5, max: 6 });
  });
});
