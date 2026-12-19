import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, seedProject } from "./helpers";

// Phase 8 — Photos tab, credits drawer and the Photos & media library. The worker is not connected in these runs,
// so nothing calls a photo site: searches and "Find photos for all" show "Not connected yet".
test.skip(!process.env.E2E_FAKE_SUPABASE, "Photos tests need the fake Supabase stand-in");
const EDITOR = process.env.E2E_FAKE_ROLE === "editor";

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const CREDIT = "Motorola i1000plus phone — photo by Jane Doe, CC BY-SA 4.0, commons.wikimedia.org/wiki/File:Nextel_i1000plus.jpg";

/** A video with a plan of three scenes: a photo scene with a checked photo attached, a photo pair still to find, a doodle. */
async function seedPhotos(request: APIRequestContext, title: string): Promise<{ id: string; assetTitle: string }> {
  const id = await seedProject(request, { title, channel: "handset-graveyard", status: "in_progress", currentStep: 5 });
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 20 * 3600_000).toISOString();
  const post = (table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  const plan = crypto.randomUUID();
  await post("scene_plans", [
    {
      id: plan,
      project_id: id,
      version: 1,
      look: "doodle",
      character_style: "stick",
      status: "approved",
      summary_lines: [],
      counts: {},
      notes: "",
      music_on: false,
      approved_counts: null,
      approved_look: null,
      approved_by: null,
      approved_at: now,
      changes_comment: null,
      job_id: null,
      created_by: null,
      created_at: now,
      updated_at: now,
    },
  ]);
  const scenes = [
    { kind: "photo_full", description: "Real Nextel phone photo", spec: { photo_query: "Nextel i1000plus", move: "push_in" }, needs: [] },
    { kind: "photo_pair", description: "Two old phones side by side", spec: { a_query: "Nokia 3310", b_query: "Motorola StarTAC" }, needs: ["photo"] },
    { kind: "doodle", description: "Network tower falls", spec: { layout: "single", items: [{ type: "sprite", name: "phone", slot: 0 }] }, needs: [] },
  ].map((s, k) => ({
    id: crypto.randomUUID(),
    project_id: id,
    plan_id: plan,
    idx: k + 1,
    chapter_no: 1,
    t0: k * 5,
    t1: k * 5 + 5,
    sentence_from: k,
    sentence_to: k,
    ...s,
    asset_ids: [],
    prompt: null,
    style_slug: null,
    spec_hash: "seed",
    thumb_path: null,
    updated_at: now,
    created_at: now,
  }));
  await post("scenes", scenes);
  const asset = crypto.randomUUID();
  const path = `projects/${id}/asset_original/${crypto.randomUUID()}.jpg`;
  const assetTitle = `Motorola i1000plus phone ${title}`;
  await post("assets", [
    {
      id: asset,
      project_id: id,
      kind: "photo",
      source: "wikimedia",
      title: assetTitle,
      source_url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Nextel_i1000plus.jpg",
      page_url: "https://commons.wikimedia.org/wiki/File:Nextel_i1000plus.jpg",
      author: "Jane Doe",
      licence: "CC BY-SA 4.0",
      licence_url: null,
      credit_line: CREDIT,
      width: 3872,
      height: 2592,
      duration_seconds: null,
      fps: null,
      sharpness: 214.3,
      gate: "pass",
      gate_message: "",
      path,
      preview_path: null,
      cutout_path: null,
      card_path: null,
      crop: null,
      treatment: "full",
      cutout_tolerance: 18,
      real_person_owner_supplied: false,
      private_data_checked_by: null,
      private_data_checked_at: null,
      auto_picked: false,
      for_scene_id: scenes[0]!.id,
      for_slot: "main",
      fetch_state: "ready",
      fetch_error: null,
      job_id: null,
      proxy_key: null,
      created_by: null,
      created_at: now,
      updated_at: now,
    },
  ]);
  await post("media_files", [{ id: crypto.randomUUID(), path, kind: "asset_original", retention: "working", project_id: id, bytes: 1000, content_type: "image/jpeg", expires_at: later, deleted_at: null, created_at: now }]);
  await post("scene_assets", [{ scene_id: scenes[0]!.id, slot: "main", project_id: id, asset_id: asset, state: "attached", created_by: null, created_at: now, updated_at: now }]);
  return { id, assetTitle };
}

test("Photos tab: progress line, scene list, quality numbers, credits drawer, no sideways scroll", async ({ page, request }, info) => {
  const { id } = await seedPhotos(request, `Photos tab ${info.project.name}${EDITOR ? " editor" : ""}`);
  await open(page, `/projects/${id}?tab=photos`);
  await expect(page.getByText("2 scenes need a photo · 1 done · 1 to go")).toBeVisible();
  // The tab opens on the first scene still to find (scene 2); go to scene 1, which has its photo.
  await expect(page.getByRole("heading", { name: "Scene 2" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Left photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask the owner for this photo" })).toBeVisible();
  await expect(page.getByText(EDITOR ? "Not connected yet — ask the owner to add the key in Settings" : /Not connected yet — add your key in/).first()).toBeVisible();
  if (page.viewportSize()!.width < 1024) await page.getByRole("combobox", { name: "Scene", exact: true }).selectOption({ index: 0 });
  else await page.getByRole("button", { name: /^Scene 1 / }).click();
  await expect(page.getByRole("heading", { name: "Scene 1" })).toBeVisible();
  await expect(page.getByText("Width 3,872 px — good for full screen")).toBeVisible();
  await expect(page.getByText("Sharpness 214 — good")).toBeVisible();
  // The worker is not connected: no photo site is called, and the button gives way to the grey card.
  await expect(page.getByRole("button", { name: "Find photos for all" })).toHaveCount(0);
  await expect(page.getByText(/Not connected yet/).first()).toBeVisible();
  await expectNoSideScroll(page);

  await page.getByRole("button", { name: /^Credits/ }).click();
  const drawer = page.getByRole("dialog", { name: "Image credits" });
  await expect(drawer.getByText(CREDIT)).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Copy as one line" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Copy full list" })).toBeVisible();
  await expectNoSideScroll(page);
});

test("Photos & media library: the seeded photo shows where it is used; filters and the old address work", async ({ page, request }, info) => {
  const { id, assetTitle } = await seedPhotos(request, `Library ${info.project.name}${EDITOR ? " editor" : ""}`);
  await open(page, `/assets?project=${id}`);
  await expect(page.getByRole("heading", { name: "Photos & media" })).toBeVisible();
  await expect(page.getByText(assetTitle)).toBeVisible();
  await expect(page.getByRole("link", { name: /scene 1$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Use in a project" })).toBeVisible();
  // The 24-hour countdown reads as words (it once showed "[object Object]").
  await expect(page.getByText(/^Deleted in \d+ h \d+ min$/).first()).toBeVisible();
  await expect(page.getByText("[object Object]")).toHaveCount(0);
  await expectNoSideScroll(page);

  await open(page, `/assets?project=${id}&file=deleted`);
  await expect(page.getByText("Nothing matches these filters.")).toBeVisible();
  await expectNoSideScroll(page);

  await open(page, "/media");
  await expect(page).toHaveURL(/\/assets$/);
});

test("Saved images: save a photo for future videos, find it under Saved images and on a scene's picker", async ({ page, request }, info) => {
  const { id, assetTitle } = await seedPhotos(request, `Saved ${info.project.name}${EDITOR ? " editor" : ""}`);
  await open(page, `/assets?project=${id}`);
  // Owner and editors can both save.
  await page.getByRole("button", { name: "Save for future videos" }).click();
  await expect(page.getByText("Saved for future videos. It will not be deleted by the 10-day cleanup.")).toBeVisible();

  await open(page, "/assets?saved=1");
  const card = page.getByRole("listitem").filter({ hasText: assetTitle });
  await expect(card).toBeVisible();
  await expect(card.getByText("Saved", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Remove from saved" })).toBeVisible();
  // A saved photo shows no 24-hour countdown.
  await expect(card.getByText(/^Deleted in /)).toHaveCount(0);
  await expectNoSideScroll(page);

  await open(page, `/projects/${id}?tab=photos`);
  await expect(page.getByRole("heading", { name: "Saved images" })).toBeVisible();
  await page.getByRole("button", { name: "Pick from Saved images" }).click();
  const picker = page.getByTestId("saved-picker");
  await expect(picker.getByText(assetTitle)).toBeVisible();
  await expect(picker.getByRole("button", { name: "Attach to scene" }).first()).toBeVisible();
  await expectNoSideScroll(page);
});
