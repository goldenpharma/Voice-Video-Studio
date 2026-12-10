// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { FakeDb } from "./helpers/fake-db";
import { checkContent, contentMessage, productTerms, PRODUCT_MESSAGE, scriptProducts } from "@/lib/content-check";
import { ContentCheckLine } from "@/components/content/ContentCheckLine";

const root = path.resolve(__dirname, "../..");
const V = JSON.parse(readFileSync(path.join(root, "shared/content-check-vectors.json"), "utf8")) as {
  brand_terms: string[];
  script: string;
  cases: { text: string; ai: boolean; blocked: boolean; labels: string[]; products: string[] }[];
};
const TERMS = productTerms(V.brand_terms, V.script);

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
const { guardContent } = await import("@/lib/content-check-server");

beforeEach(() => {
  db = new FakeDb();
});

describe("content check v2", () => {
  it("device list copy is the same as shared/", () => {
    expect(JSON.parse(readFileSync(path.join(root, "web/src/lib/shared/device-brands.json"), "utf8"))).toEqual(JSON.parse(readFileSync(path.join(root, "shared/device-brands.json"), "utf8")));
  });

  it.each(V.cases.map((c) => [c.text + (c.ai ? " (AI)" : ""), c] as const))("%s", (_n, c) => {
    const r = checkContent(c.text, { ai: c.ai, products: TERMS });
    expect({ blocked: r.blocked, labels: r.labels, products: r.products }).toEqual({ blocked: c.blocked, labels: c.labels, products: c.products });
  });

  it("a prompt with a man and his dog passes untouched: no message, no warning", () => {
    const r = checkContent("a man and his dog", { ai: true, products: TERMS });
    expect(r).toMatchObject({ blocked: false, message: null, productMessage: null, hits: [] });
    const { container } = render(<ContentCheckLine check={r} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("casino roulette is blocked with the plan's red line", () => {
    const r = checkContent("casino roulette");
    expect(r.blocked).toBe(true);
    expect(r.message).toBe(
      "This mentions gambling. The studio does not make content about: gambling, alcohol, dating, magic or fortune telling, idol stories, immodest images, interest-based (riba) products.",
    );
    expect(contentMessage(["alcohol"])).toMatch(/^This mentions alcohol\. /);
  });

  it("iPhone 4 in an AI prompt offers the switch to a real photo", () => {
    const r = checkContent("an iPhone 4 glowing on a desk", { ai: true, products: TERMS });
    expect(r).toMatchObject({ blocked: true, products: ["iPhone"], productMessage: PRODUCT_MESSAGE });
    const onSwitch = vi.fn();
    render(<ContentCheckLine check={r} onSwitchToPhoto={onSwitch} />);
    screen.getByRole("button", { name: "Switch to photo" }).click();
    expect(onSwitch).toHaveBeenCalled();
    expect(screen.getByText(/Real products must be real photos, not AI/)).toBeInTheDocument();
  });

  it("finds product names in a script", () => {
    expect(scriptProducts(V.script)).toEqual(expect.arrayContaining(["iPhone", "N-Gage", "V3", "BlackBerry"]));
  });
});

describe("server guard", () => {
  it("refuses a blocked text and records only the matched terms", async () => {
    const r = await guardContent({ projectId: "p1", memberId: "m1", fields: [{ where: "scene 14 prompt", text: "A neon casino sign above a crowd of happy people", ai: true }], products: TERMS });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^Scene 14 prompt: This mentions gambling\./) });
    expect(db.rows("content_check_events")).toEqual([expect.objectContaining({ project_id: "p1", where_text: "scene 14 prompt", matched: ["casino"], created_by: "m1" })]);
  });

  it("lets people and animals through and records nothing", async () => {
    expect(await guardContent({ projectId: "p1", memberId: "m1", fields: [{ where: "scene 2 prompt", text: "a grandmother and her cat", ai: true }], products: TERMS })).toEqual({ ok: true });
    expect(db.rows("content_check_events")).toHaveLength(0);
  });
});
