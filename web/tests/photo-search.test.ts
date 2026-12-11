import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hiddenLines, licenceOf, parseFor, searchUrl, stripHtml, type PhotoSource } from "@/lib/photo-search-core";

const root = path.resolve(__dirname, "../..");
const dir = path.join(root, "shared/photo-search");
const read = (f: string) => JSON.parse(readFileSync(path.join(dir, f), "utf8"));
type Expect = { order: string[]; licences: string[]; authors: string[]; too_small: boolean[]; hidden_licence: number; hidden_people: number; credit_first?: string };
const expected = read("expected.json") as Record<string, Expect>;

import { searchPhotos } from "@/lib/photo-search";

describe("photo search (recorded answers)", () => {
  for (const [file, want] of Object.entries(expected)) {
    if (file === "note") continue;
    const source: PhotoSource = file.startsWith("wikimedia") ? "wikimedia" : "openverse";
    it(`${file}: keeps only reusable licences, hides named-person portraits, greys small photos`, () => {
      const out = parseFor(source, read(file));
      expect(out.results.map((r) => r.title)).toEqual(want.order);
      expect(out.results.map((r) => r.licence)).toEqual(want.licences);
      expect(out.results.map((r) => r.author)).toEqual(want.authors);
      expect(out.results.map((r) => r.tooSmall)).toEqual(want.too_small);
      expect(out.hiddenLicence).toBe(want.hidden_licence);
      expect(out.hiddenPeople).toBe(want.hidden_people);
      if (want.credit_first) expect(out.results[0]!.creditLine).toBe(want.credit_first);
      for (const r of out.results) {
        expect(r.width === null || r.width > 0).toBe(true);
        expect(["pd", "cc0", "by", "by-sa"]).toContain(r.licenceKey);
        // NC / ND are never returned.
        expect(r.licence).not.toMatch(/NC|ND/);
      }
    });
  }

  it("never returns non-commercial or no-derivatives licences", () => {
    for (const bad of ["CC BY-NC 2.0", "CC BY-NC-SA 4.0", "CC BY-ND 3.0", "CC BY-NC-ND 4.0", "GFDL", "Fair use", "All rights reserved"]) {
      expect(licenceOf(bad)).toBeNull();
    }
    expect(licenceOf("CC BY-SA 3.0", "cc-by-sa-3.0")).toEqual({ key: "by-sa", label: "CC BY-SA 3.0" });
    expect(licenceOf("Public domain", "pd")).toEqual({ key: "pd", label: "Public domain" });
    expect(licenceOf("CC0", "cc0")).toEqual({ key: "cc0", label: "CC0" });
    expect(licenceOf("CC BY 4.0", "", true)).toBeNull();
  });

  it("strips HTML from Commons authors", () => {
    expect(stripHtml('<a href="//x">Jane&nbsp;Doe</a> &amp; Co')).toBe("Jane Doe & Co");
  });

  it("asks Commons for bitmaps with imageinfo, and Openverse for commercial-use licences", () => {
    const w = new URL(searchUrl("wikimedia", "Nextel store 2004"));
    expect(w.searchParams.get("gsrsearch")).toBe("Nextel store 2004 filetype:bitmap");
    expect(w.searchParams.get("gsrnamespace")).toBe("6");
    expect(w.searchParams.get("iiprop")).toBe("url|size|mime|extmetadata");
    expect(w.searchParams.get("iiurlwidth")).toBe("440");
    expect(w.searchParams.get("gsrlimit")).toBe("30");
    const o = new URL(searchUrl("openverse", "old phone"));
    expect(o.searchParams.get("license_type")).toBe("commercial");
  });

  it("says how many were hidden and why", () => {
    expect(hiddenLines({ hiddenLicence: 12, hiddenPeople: 1 })).toEqual([
      "12 results hidden (licence does not allow this use)",
      "Photos of named people are not sourced by the app — the owner can upload them.",
    ]);
    expect(hiddenLines({ hiddenLicence: 0, hiddenPeople: 0 })).toEqual([]);
  });

  it("sends a generic User-Agent and turns failures and empty answers into plain lines", async () => {
    const seen: RequestInit[] = [];
    const ok = await searchPhotos("wikimedia", "Nextel phone", async (_u, init) => {
      seen.push(init);
      return new Response(JSON.stringify(read("wikimedia-nextel.json")), { status: 200 });
    });
    expect(ok.ok && ok.results.length).toBe(4);
    expect((seen[0]!.headers as Record<string, string>)["User-Agent"]).toBe("DhamakaStudio/1.0 (https://github.com/goldenpharma/Voice-Video-Studio)");
    const empty = await searchPhotos("wikimedia", "Nextel store 2004", async () => new Response(JSON.stringify(read("wikimedia-empty.json"))));
    expect(empty).toMatchObject({ ok: true, empty: "Nothing found for 'Nextel store 2004'. Try fewer words, or upload a photo." });
    const down = await searchPhotos("wikimedia", "phone", async () => new Response("busy", { status: 503 }));
    expect(down).toEqual({ ok: false, error: "Wikimedia did not answer. Try again, or upload a photo." });
    const thrown = await searchPhotos("openverse", "phone", async () => {
      throw new Error("offline");
    });
    expect(thrown).toEqual({ ok: false, error: "Openverse did not answer. Try again, or upload a photo." });
  });
});
