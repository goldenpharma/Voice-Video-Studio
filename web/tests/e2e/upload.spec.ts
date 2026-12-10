import { deflateSync } from "node:zlib";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, reload, seedProject } from "./helpers";

// Phase 15 — Upload pack at 380 px and 1280 px: thumbnails uploaded by the owner and checked at exactly 1280 × 720
// (a wrong one is refused with its real size), the browse-size rows on dark and light, title checks, the description
// with chapter times from the voice (0:00 first, a short chapter flagged), image credits by themselves, 8–12 tags and
// "Copy tags", the transcript in 3 parts, settings, and no thumbnail-making button anywhere (rule 13). The Tamil test
// uses Golden Pharma: shell.spec keeps Computer World empty. The worker and
// Claude are not connected in these runs; thumb.check and the Claude jobs are tested on the worker and in unit tests.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Upload pack tests need the fake Supabase stand-in");

const ROLE = process.env.E2E_FAKE_ROLE ?? "owner";

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const post = (request: APIRequestContext, table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });

// ---------------------------------------------------------------- a real PNG of any size (solid colour)

const CRC = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- a timed, built-ish video

/** Four sentences over 60 s; chapters at 0:00, 0:30 and 0:35 (that one is only 5 s long). */
const SENTENCES = ["Nokia bet the company on a phone for gamers.", "It looked like a taco.", "Nobody wanted to hold it sideways.", "By 2005 it was gone."];
const STARTS = [0, 30, 35, 50];
const LONG_A = "Why the Nokia N-Gage Taco Phone Failed So Badly That Nokia Never Tried Gaming Phones Again Ever";

async function seedPackProject(request: APIRequestContext, title: string, channel = "handset-graveyard"): Promise<string> {
  const id = await seedProject(request, {
    title,
    channel,
    status: "in_progress",
    currentStep: 8,
    script: SENTENCES.join(" "),
    steps: [1, 2, 3, 4, 5, 6, 7].map((no) => ({ no, state: "done" })),
  });
  const now = new Date().toISOString();
  const vo = crypto.randomUUID();
  await post(request, "voiceovers", [{ id: vo, project_id: id, source: "take", name: "voice.wav", original_path: `projects/${id}/voiceover/x.wav`, duration_seconds: 60, pauses: [], peaks: [], intake_status: "ok", intake_report: {}, job_id: null, accepted_by: null, accepted_at: now, is_current: true, created_at: now }]);
  await post(request, "alignments", [
    {
      id: crypto.randomUUID(),
      project_id: id,
      voiceover_id: vo,
      script_version: 1,
      sentences: SENTENCES.map((text, k) => ({ i: k, para: 0, chapter_no: null, text, t0: STARTS[k], t1: (STARTS[k + 1] ?? 60) - 0.2, matched: true, words: [] })),
      match_percent: 98,
      unmatched_runs: [],
      overrides: {},
      pauses: [],
      duration_seconds: 60,
      srt: "",
      created_at: now,
    },
  ]);
  await post(request, "chapters", [
    { id: crypto.randomUUID(), project_id: id, no: 1, title: "The big bet", sentence_index: 0, t0: 0, source: "heading", created_at: now },
    { id: crypto.randomUUID(), project_id: id, no: 2, title: "The taco", sentence_index: 1, t0: 30, source: "heading", created_at: now },
    { id: crypto.randomUUID(), project_id: id, no: 3, title: "Sideways", sentence_index: 2, t0: 35, source: "heading", created_at: now },
  ]);
  await post(request, "subtitle_texts", [{ id: crypto.randomUUID(), project_id: id, clean_text: `${SENTENCES.join("\n\n")}\n\nThanks for watching.\n\nSee you next time.`, created_at: now, updated_at: now }]);
  await post(request, "project_titles", [
    { project_id: id, slot: "A", title: LONG_A, preferred: false, why: "", updated_at: now },
    { project_id: id, slot: "B", title: "The Phone Nobody Wanted to Hold Sideways", preferred: false, why: "", updated_at: now },
    { project_id: id, slot: "C", title: "", preferred: false, why: "", updated_at: now },
  ]);
  // One credited photo on scene 1: the image credits line fills itself in.
  const plan = crypto.randomUUID();
  const scene = crypto.randomUUID();
  const asset = crypto.randomUUID();
  await post(request, "scene_plans", [
    { id: plan, project_id: id, version: 1, look: "doodle", character_style: "none", status: "approved", summary_lines: [], counts: {}, notes: "", music_on: false, approved_counts: null, approved_look: null, approved_by: null, approved_at: null, changes_comment: null, job_id: null, created_by: null, created_at: now, updated_at: now },
  ]);
  await post(request, "scenes", [
    { id: scene, project_id: id, plan_id: plan, idx: 1, chapter_no: 1, t0: 0, t1: 30, sentence_from: 0, sentence_to: 0, kind: "photo_push", description: "The N-Gage", spec: {}, needs: ["photo"], asset_ids: [], prompt: null, style_slug: null, spec_hash: "seed", thumb_path: null, updated_at: now, created_at: now },
  ]);
  await post(request, "assets", [
    { id: asset, project_id: id, kind: "photo", source: "wikimedia", title: "Nokia N-Gage", source_url: null, page_url: "https://commons.wikimedia.org/wiki/File:N-Gage.jpg", author: "Jane Doe", licence: "CC BY 2.0", licence_url: null, credit_line: "Nokia N-Gage — Jane Doe, CC BY 2.0", width: 3000, height: 2000, path: `projects/${id}/asset/${asset}.jpg`, fetch_state: "ready", gate: "pass", created_by: null, created_at: now, updated_at: now },
  ]);
  await post(request, "scene_assets", [{ scene_id: scene, slot: "main", project_id: id, asset_id: asset, state: "attached", created_by: null, created_at: now, updated_at: now }]);
  return id;
}

/** On a phone the pack is an accordion: open a section if it is closed. */
async function openSection(page: Page, id: string) {
  const head = page.getByTestId(`pack-section-${id}`).locator("h2 button");
  if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
}

test("upload pack: thumbnails at exactly 1280 × 720, browse rows, titles, description, credits, tags and transcript", async ({ page, request, context }, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await seedPackProject(request, `Upload pack ${info.project.name} ${ROLE}`);
  await open(page, `/projects/${id}?tab=upload`);
  await expect(page.getByTestId("upload-pack")).toBeVisible();
  // Step 6 (build) is done in this seed, so there is no "not built yet" note (project.spec checks that note).
  await expect(page.getByTestId("pack-not-built")).toHaveCount(0);
  // Rule 13: the app never makes thumbnails.
  await expect(page.getByRole("button", { name: /generate|make thumbnail|create thumbnail/i })).toHaveCount(0);

  // Thumbnails: a correct one is kept; a wrong size is refused with its real size and never uploaded.
  await openSection(page, "thumbnails");
  await page.getByTestId("thumb-file-A").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png(1280, 720, [208, 63, 45]) });
  await expect(page.getByTestId("thumb-size-A")).toHaveText("1280 × 720 — correct");
  await expect(page.getByTestId("thumb-img-A")).toBeVisible();
  await page.getByTestId("thumb-file-B").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: png(1024, 576, [40, 92, 160]) });
  await expect(page.getByTestId("thumb-refused-B")).toContainText("1024 × 576 — must be exactly 1280 × 720. This one was not uploaded.");
  await expect(page.getByTestId("thumb-size-B")).toHaveCount(0);
  await expect(page.getByTestId("thumb-notes")).toContainText("Add B and C for the A/B test.");

  // Browse size on dark and light, with the matching title under each.
  await expect(page.getByTestId("browse-dark")).toBeVisible();
  await expect(page.getByTestId("browse-light")).toBeVisible();
  await expect(page.getByTestId("browse-dark")).toContainText("The Phone Nobody Wanted to Hold Sideways");
  await page.getByTestId("thumb-words-A").fill("This phone was the worst ever made by Nokia");
  await expect(page.getByTestId("pack-section-thumbnails")).toContainText("More than about six words is hard to read at this size.");
  await expectNoSideScroll(page);

  // Titles: over 90 characters and a missing must-have word are flagged.
  await openSection(page, "titles");
  await expect(page.getByTestId("title-problems-A")).toContainText(`${LONG_A.length} characters — keep it to 90.`);
  await page.getByTestId("title-must-include").fill("N-Gage");
  await expect(page.getByTestId("title-problems-B")).toContainText("Title must include 'N-Gage'.");
  await expect(page.getByTestId("title-A")).toContainText(`${LONG_A.length} / 90`);

  // Description: chapter times from the voice, first is 0:00, the 5-second chapter is flagged, credits by themselves.
  await openSection(page, "description");
  const preview = page.getByTestId("pack-preview");
  await expect(preview).toContainText("0:00 The big bet");
  await expect(preview).toContainText("0:30 The taco");
  await expect(preview).toContainText("Nokia N-Gage — Jane Doe, CC BY 2.0");
  await expect(page.getByTestId("chapters-rule")).toContainText("under 10 seconds");
  await expect(page.getByTestId("pack-credits")).toContainText("Image credits: Nokia N-Gage — Jane Doe, CC BY 2.0");
  await page.getByTestId("pack-hook").fill("Nokia bet the company on gamers.\nIt looked like a taco.");
  await expect(preview).toContainText("Nokia bet the company on gamers.");
  await page.getByTestId("description-save").click();
  await expect(page.getByText("Description saved.")).toBeVisible();

  // Tags: 8–12 needed; Copy tags gives one comma line ending with a comma.
  await openSection(page, "tags");
  const input = page.getByTestId("tag-input");
  for (const t of ["nokia", "n-gage", "dead phones", "taco phone", "gaming phone", "phone history", "tech fails"]) {
    await input.fill(t);
    await input.press("Enter");
  }
  await expect(page.getByTestId("tags-count")).toContainText("7 tags");
  await expect(page.getByTestId("tags-problems")).toContainText("Add 1 more tag");
  await input.fill("2003");
  await input.press("Enter");
  await expect(page.getByTestId("tags-count")).toContainText("8 tags");
  await expect(page.getByTestId("tags-problems")).toHaveCount(0);
  await page.getByTestId("copy-tags").click();
  await expect(page.getByText("Tags copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("nokia, n-gage, dead phones, taco phone, gaming phone, phone history, tech fails, 2003,");
  await page.getByTestId("tags-save").click();
  await expect(page.getByText("Tags saved.")).toBeVisible();

  // Transcript in 3 parts, with the Auto-sync note (rule 14: no SRT pushed).
  await openSection(page, "transcript");
  await expect(page.getByTestId("pack-transcript")).toContainText("Paste this in YouTube Studio → Subtitles → Add → Auto-sync.");
  for (const n of [1, 2, 3]) await expect(page.getByTestId(`copy-part-${n}`)).toBeVisible();
  await page.getByTestId("copy-part-1").click();
  await expect(page.getByText("Part 1 copied.")).toBeVisible();

  // Settings: the English channel always declares altered content; no switch.
  await openSection(page, "settings");
  await expect(page.getByTestId("setting-altered")).toHaveText("Yes");
  await expect(page.getByTestId("setting-made")).toHaveText("No");
  await expect(page.getByTestId("altered-switch")).toHaveCount(0);

  // Scheduling stays closed until steps 8–10 are done; the saved pieces survive a reload.
  await expect(page.getByTestId("pack-continue")).toBeDisabled();
  await expect(page.getByTestId("pack-count")).toContainText("of 7 sections complete");
  await reload(page);
  await openSection(page, "tags");
  await expect(page.getByTestId("tag-chip")).toHaveCount(8);
  await openSection(page, "description");
  await expect(page.getByTestId("pack-hook")).toHaveValue("Nokia bet the company on gamers.\nIt looked like a taco.");
  await expect(page.getByTestId("hook-suggest")).toHaveCount(0);
  await expectNoSideScroll(page);
});

test("upload pack: the Tamil channels' altered-content switch is owner-only", async ({ page, request }, info) => {
  const id = await seedPackProject(request, `Upload pack Tamil ${info.project.name} ${ROLE}`, "golden-pharma");
  await open(page, `/projects/${id}?tab=upload`);
  await openSection(page, "settings");
  await expect(page.getByTestId("setting-altered")).toHaveText("Yes — narration is AI");
  await expect(page.getByTestId("setting-video")).toHaveText(/Tamil/);
  if (ROLE === "owner") {
    const sw = page.getByTestId("altered-switch");
    await expect(sw).toBeVisible();
    await sw.getByRole("button", { name: "No", exact: true }).click();
    await expect(page.getByTestId("setting-altered")).toHaveText("No — set by the owner");
    await sw.getByRole("button", { name: "Automatic" }).click();
    await expect(page.getByTestId("setting-altered")).toHaveText("Yes — narration is AI");
  } else {
    await expect(page.getByTestId("altered-switch")).toHaveCount(0);
  }
  await expectNoSideScroll(page);
});
