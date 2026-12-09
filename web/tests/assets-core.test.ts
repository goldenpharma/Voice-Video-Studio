import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  attachProblem,
  checkMediaFile,
  creditsFullList,
  creditsOneLine,
  defaultTreatment,
  gateFor,
  indian,
  linkProblem,
  maxDrawWidth,
  mediaNeedFor,
  qualityLines,
  searchWordsFor,
  slotState,
  slotsFor,
  topLine,
  treatmentsFor,
} from "@/lib/assets-core";

const root = path.resolve(__dirname, "../..");
const vectors = JSON.parse(readFileSync(path.join(root, "shared/photo-gate-vectors.json"), "utf8")) as {
  cases: { width: number; sharpness: number; gate: string; lines: string[]; max_draw_width: number | null }[];
};

describe("photo quality gate (rule 18)", () => {
  it("gives the same answers as the worker for every shared vector", () => {
    for (const c of vectors.cases) {
      const g = gateFor(c.width, c.sharpness);
      expect(g).toBe(c.gate);
      expect(qualityLines(c.width, c.sharpness)).toEqual(c.lines);
      expect(maxDrawWidth(c.width, g)).toBe(c.max_draw_width);
    }
  });

  it("groups digits the Indian way", () => {
    expect([0, 999, 1000, 3872, 125000, 1234567].map(indian)).toEqual(["0", "999", "1,000", "3,872", "1,25,000", "12,34,567"]);
  });

  it("offers full screen only to photos that pass, and portrait pan only to tall photos", () => {
    expect(treatmentsFor({ kind: "photo", gate: "pass", width: 3000, height: 2000 })).toEqual(["full", "photo_card", "cutout"]);
    expect(treatmentsFor({ kind: "photo", gate: "small_only", width: 1600, height: 2400 })).toEqual(["photo_card", "cutout", "portrait_pan"]);
    expect(treatmentsFor({ kind: "photo", gate: "reject", width: 4000, height: 3000 })).toEqual([]);
    expect(defaultTreatment({ kind: "photo", gate: "pass", width: 3000, height: 2000 }, "photo_full")).toBe("full");
    expect(defaultTreatment({ kind: "photo", gate: "pass", width: 3000, height: 2000 }, "doodle")).toBe("photo_card");
    expect(defaultTreatment({ kind: "photo", gate: "small_only", width: 1600, height: 1000 }, "photo_full")).toBe("photo_card");
  });

  it("refuses to attach a rejected photo or a small photo at full screen", () => {
    const base = { kind: "photo", fetch_state: "ready", width: 4000, height: 3000 };
    expect(attachProblem({ ...base, gate: "reject" }, "photo", "photo_card")).toMatch(/too blurry/);
    expect(attachProblem({ ...base, gate: "small_only", width: 1600 }, "photo", "full")).toMatch(/too narrow for full screen/);
    expect(attachProblem({ ...base, gate: "small_only", width: 1600 }, "photo", "photo_card")).toBeNull();
    expect(attachProblem({ ...base, gate: "pass" }, "photo", "full")).toBeNull();
    expect(attachProblem({ ...base, gate: "pass" }, "recording", null)).toMatch(/recording/);
    expect(attachProblem({ ...base, gate: "not_checked", fetch_state: "fetching" }, "photo", "full")).toMatch(/still being checked/);
  });
});

describe("scenes and slots", () => {
  it("knows which scenes need a photo or a recording, and their slots", () => {
    expect(mediaNeedFor("photo_full", { photo_query: "Nextel phone" })).toBe("photo");
    expect(mediaNeedFor("doodle", { items: [{ type: "cutout", name: "Nextel i1000" }] })).toBe("photo");
    expect(mediaNeedFor("doodle", { items: [{ type: "sprite", name: "phone" }] })).toBeNull();
    expect(mediaNeedFor("recording", {})).toBe("recording");
    // Phase 10: cards footage comes from the sides' recordings, not from scene slots.
    expect(mediaNeedFor("clip", {})).toBeNull();
    expect(mediaNeedFor("split", {})).toBeNull();
    expect(mediaNeedFor("recording", { side: "A", section: "Step 1" })).toBeNull();
    expect(slotsFor("photo_pair")).toEqual(["a", "b"]);
    expect(slotsFor("photo_full")).toEqual(["main"]);
  });

  it("takes the search words from the plan", () => {
    expect(searchWordsFor({ kind: "photo_full", spec: { photo_query: "Nextel store 2004" }, description: "x" }, "main")).toBe("Nextel store 2004");
    expect(searchWordsFor({ kind: "photo_pair", spec: { a_query: "Nokia 3310", b_query: "iPhone 3G" }, description: "" }, "b")).toBe("iPhone 3G");
    expect(searchWordsFor({ kind: "doodle", spec: { items: [{ type: "photo_card", name: "Motorola Razr" }] }, description: "d" }, "main")).toBe("Motorola Razr");
    expect(searchWordsFor({ kind: "doodle", spec: {}, description: "A cell tower" }, "main")).toBe("A cell tower");
  });

  it("names each slot's state", () => {
    expect(slotState(null, null)).toBe("to_find");
    expect(slotState(null, "reject")).toBe("rejected");
    expect(slotState({ state: "attached", asset_id: "a" }, "reject")).toBe("picked");
    expect(slotState({ state: "auto_picked", asset_id: "a" }, null)).toBe("auto_picked");
    expect(slotState({ state: "owner_needed", asset_id: null }, null)).toBe("owner_needed");
    expect(topLine(38, 7)).toBe("38 scenes need a photo · 7 done · 31 to go");
  });
});

describe("files, links and credits", () => {
  it("checks upload types and limits (photos 50 MB, recordings 2 GB)", () => {
    expect(checkMediaFile("a.JPG", 1000)).toMatchObject({ ok: true, kind: "photo", ext: "jpg" });
    expect(checkMediaFile("a.webm", 10)).toMatchObject({ ok: true, kind: "recording" });
    expect(checkMediaFile("a.png", 51 * 1024 * 1024)).toMatchObject({ ok: false });
    expect(checkMediaFile("a.mov", 3 * 1024 ** 3)).toMatchObject({ ok: false });
    expect(checkMediaFile("a.gif", 10)).toMatchObject({ ok: false });
  });

  it("accepts only http(s) addresses on the open internet", () => {
    expect(linkProblem("https://example.org/a.jpg")).toBeNull();
    for (const bad of ["ftp://x.org/a.jpg", "file:///etc/passwd", "http://localhost/a.png", "http://192.168.1.4/a.png", "http://10.0.0.1/x", "nonsense", "http://2130706433/", "http://0x7f.1/", "http://127.1/", "http://100.64.0.1/", "http://169.254.169.254.nip.io/", "http://[::ffff:127.0.0.1]/", "http://0/"]) {
      expect(linkProblem(bad)).not.toBeNull();
    }
  });

  it("copies credits as one line or a full list, skipping missing ones", () => {
    const rows = [
      { assetId: "1", firstScene: 2, title: "Phone", creditLine: "Phone — photo by Jane Doe, CC BY-SA 4.0, commons.wikimedia.org/wiki/File:P.jpg", licence: "CC BY-SA 4.0", pageUrl: null },
      { assetId: "2", firstScene: 5, title: "Tower", creditLine: "", licence: "", pageUrl: null },
      { assetId: "3", firstScene: 7, title: "Store", creditLine: "Store — photo by Bob, CC BY 2.0", licence: "CC BY 2.0", pageUrl: null },
    ];
    expect(creditsOneLine(rows)).toBe("Image credits: Phone — photo by Jane Doe, CC BY-SA 4.0, commons.wikimedia.org/wiki/File:P.jpg; Store — photo by Bob, CC BY 2.0");
    expect(creditsFullList(rows).split("\n")).toHaveLength(2);
  });
});
