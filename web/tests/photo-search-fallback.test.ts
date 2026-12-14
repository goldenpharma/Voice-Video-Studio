import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { queryVariants, searchUrl, wikimediaProblem } from "@/lib/photo-search-core";
import { searchPhotos } from "@/lib/photo-search";
import { phoneModelWords, samePhoneModel } from "@/lib/assets-core";

// Fix 24: Wikimedia "too busy" answers, fewer-words retries, Openverse page size and same-phone reuse.

const dir = path.resolve(__dirname, "../../shared/photo-search");
const read = (f: string) => JSON.parse(readFileSync(path.join(dir, f), "utf8"));
const BUSY = { batchcomplete: "", warnings: { search: { "*": "An error has occurred while searching: Search is currently too busy. Please try again later." } } };
const noWait = async () => undefined;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe("photo search fixes", () => {
  it("asks Openverse for at most 20 results (more needs a sign-in: 401)", () => {
    expect(searchUrl("openverse", "chocolate bar")).toContain("page_size=20");
  });

  it("builds shorter searches without dropping model numbers or the first two words", () => {
    expect(queryVariants("chocolate bar close up")).toEqual(["chocolate bar close up", "chocolate bar"]);
    expect(queryVariants("US dollar bills cash stack")).toEqual(["US dollar bills cash stack", "US dollar bills cash", "US dollar bills", "US dollar"]);
    expect(queryVariants("LG Optimus 2X camera back")).toEqual(["LG Optimus 2X camera back", "LG Optimus 2X camera", "LG Optimus 2X"]);
    expect(queryVariants("LG G Flex 2 smartphone")).toEqual(["LG G Flex 2 smartphone", "LG G Flex 2"]);
    expect(queryVariants("LG smartphone")).toEqual(["LG smartphone"]);
  });

  it("tells a busy Wikimedia answer apart from nothing found", () => {
    expect(wikimediaProblem(BUSY)).toBe("Wikimedia was too busy to search just now");
    expect(wikimediaProblem({ error: { code: "ratelimited" } })).toBe("Wikimedia refused the search (ratelimited)");
    expect(wikimediaProblem(read("wikimedia-empty.json"))).toBeNull();
    expect(wikimediaProblem(read("wikimedia-nextel.json"))).toBeNull();
  });

  it("tries a busy answer again, then says it was busy (not 'Nothing found')", async () => {
    const answers = [BUSY, read("wikimedia-nextel.json")];
    const ok = await searchPhotos("wikimedia", "chocolate bar", async () => json(answers.shift()), noWait);
    expect(ok.ok && ok.results.length).toBe(4);
    const busy = await searchPhotos("wikimedia", "chocolate bar", async () => json(BUSY), noWait);
    expect(busy).toEqual({ ok: false, error: "Wikimedia was too busy to search just now. Try again in a minute, or upload a photo." });
  });

  it("retries with fewer words and says which words found the photos", async () => {
    const asked: string[] = [];
    const r = await searchPhotos(
      "wikimedia",
      "chocolate bar close up",
      async (u) => {
        const q = new URL(u).searchParams.get("gsrsearch") ?? "";
        asked.push(q);
        return json(q === "chocolate bar filetype:bitmap" ? read("wikimedia-nextel.json") : read("wikimedia-empty.json"));
      },
      noWait,
    );
    expect(asked).toEqual(["chocolate bar close up filetype:bitmap", "chocolate bar filetype:bitmap"]);
    expect(r).toMatchObject({ ok: true, empty: null, note: "Nothing for 'chocolate bar close up' — showing results for 'chocolate bar'." });
  });

  it("does not widen a search whose only results were hidden (named-person portraits stay out)", async () => {
    const portrait = {
      query: {
        pages: {
          "1": {
            pageid: 1,
            index: 1,
            title: "File:A.jpg",
            imageinfo: [{ mime: "image/jpeg", width: 3000, url: "https://upload.wikimedia.org/a.jpg", extmetadata: { Categories: { value: "1950 births" }, LicenseShortName: { value: "CC0" } } }],
          },
        },
      },
    };
    let calls = 0;
    const r = await searchPhotos("wikimedia", "LG chief executive portrait", async () => (calls++, json(portrait)), noWait);
    expect(calls).toBe(1);
    expect(r).toMatchObject({ ok: true, results: [], hiddenPeople: 1 });
  });

  it("matches the same phone model whatever the word order, and only phones", () => {
    expect(samePhoneModel("LG Prada KE850 phone screen", "LG KE850 Prada phone")).toBe(true);
    expect(samePhoneModel("LG Chocolate KG800 phone", "LG KG800 Chocolate phone")).toBe(true);
    expect(samePhoneModel("LG Chocolate phone black", "LG KG800 Chocolate phone")).toBe(true);
    expect(samePhoneModel("LG Optimus 2X back plastic", "LG Optimus 2X smartphone")).toBe(true);
    expect(samePhoneModel("LG G Flex 2 phone", "LG G Flex smartphone")).toBe(false);
    expect(samePhoneModel("LG G4 smartphone", "LG G5 smartphone")).toBe(false);
    expect(samePhoneModel("LG smartphone", "LG G5 smartphone")).toBe(false);
    expect(samePhoneModel("chocolate bar close up", "LG Chocolate phone")).toBe(false);
    expect(phoneModelWords("US dollar bills cash")).toBeNull();
  });
});
