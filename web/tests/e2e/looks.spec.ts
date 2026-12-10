import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, seedProject } from "./helpers";

// Phase 10 — the cards look's Recordings section (Photos tab) and the scene forms of the cards and maps looks.
// The worker is not connected in these runs: uploads and "Preview this scene" show "Not connected yet".
test.skip(!process.env.E2E_FAKE_SUPABASE, "Looks tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const SENTENCES = ["Same prompt, two tools.", "The first run took nine minutes.", "Rome fell in the end.", "The road was older than every empire."];
const STARTS = [0, 4, 9, 15];
const PAUSES = [
  [3.8, 4.1],
  [8.7, 9.1],
  [14.8, 15.1],
];

type Post = (table: string, rows: unknown[]) => Promise<unknown>;

async function seedTimed(request: APIRequestContext, title: string, channel: string, look: "cards" | "maps", scenes: { kind: string; description: string; spec: Record<string, unknown> }[]) {
  const id = await seedProject(request, { title, channel, status: "needs_approval", currentStep: 4, script: SENTENCES.join(" "), steps: [1, 2, 3].map((no) => ({ no, state: "done" })).concat([{ no: 4, state: "needs_owner" }]) });
  const now = new Date().toISOString();
  const post: Post = (table, rows) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  const vo = crypto.randomUUID();
  await post("voiceovers", [{ id: vo, project_id: id, source: "upload", name: "voice.mp3", original_path: `projects/${id}/voiceover/x.mp3`, duration_seconds: 20, pauses: PAUSES, peaks: [], intake_status: "ok", intake_report: {}, job_id: null, accepted_by: null, accepted_at: now, is_current: true, created_at: now }]);
  await post("alignments", [
    {
      id: crypto.randomUUID(),
      project_id: id,
      voiceover_id: vo,
      script_version: 1,
      sentences: SENTENCES.map((text, k) => ({ i: k, para: 0, chapter_no: null, text, t0: STARTS[k], t1: (STARTS[k + 1] ?? 20) - 0.2, matched: true, words: text.split(" ").map((w, j) => [w, STARTS[k]! + j * 0.4, STARTS[k]! + j * 0.4 + 0.3]) })),
      match_percent: 95,
      unmatched_runs: [],
      overrides: {},
      pauses: PAUSES,
      duration_seconds: 20,
      srt: "",
      created_at: now,
    },
  ]);
  await post("chapters", [{ id: crypto.randomUUID(), project_id: id, no: 1, title: "The test", sentence_index: 0, t0: 0, source: "heading", created_at: now }]);
  const plan = crypto.randomUUID();
  await post("scene_plans", [
    { id: plan, project_id: id, version: 1, look, character_style: "stick", status: "draft", summary_lines: [], counts: {}, notes: "", music_on: false, approved_counts: null, approved_look: null, approved_by: null, approved_at: null, changes_comment: null, job_id: null, created_by: null, created_at: now, updated_at: now },
  ]);
  const bounds = [0, 3.98, 8.98, 14.98, 20];
  await post(
    "scenes",
    scenes.map((s, k) => ({
      id: crypto.randomUUID(),
      project_id: id,
      plan_id: plan,
      idx: k + 1,
      chapter_no: 1,
      t0: bounds[k],
      t1: bounds[k + 1],
      sentence_from: k,
      sentence_to: k,
      ...s,
      needs: [],
      asset_ids: [],
      prompt: null,
      style_slug: null,
      spec_hash: "seed",
      thumb_path: null,
      updated_at: now,
      created_at: now,
    })),
  );
  return { id, post };
}

test("cards: Recordings section shows sides A and B, adds side C, and lists a recording's sections", async ({ page, request }, info) => {
  const { id, post } = await seedTimed(request, `Recordings ${info.project.name} ${process.env.E2E_FAKE_ROLE ?? "owner"}`, "prompt-to-frame", "cards", [
    { kind: "title", description: "Round 1", spec: { big: "ROUND 1" } },
    { kind: "clip", description: "Side A run", spec: { side: "A", section: "Step 1" } },
  ]);
  await open(page, `/projects/${id}?tab=photos`);
  const rec = page.getByTestId("recordings");
  await expect(rec.getByRole("heading", { name: "Recordings" })).toBeVisible();
  await expect(rec.getByText("Upload the screen recording of each test run. Scenes that show footage need them.")).toBeVisible();
  await expect(rec.getByRole("region", { name: "Side A" })).toBeVisible();
  await expect(rec.getByRole("region", { name: "Side B" })).toBeVisible();
  await expect(rec.getByText("Not connected yet").first()).toBeVisible();
  await expectNoSideScroll(page);

  await rec.getByRole("button", { name: "Add side C" }).click();
  await expect(rec.getByRole("region", { name: "Side C" })).toBeVisible();
  // Removing side C asks first (its sections and close-ups go with it).
  await rec.getByRole("button", { name: "Remove side C" }).click();
  const confirm = page.getByRole("dialog", { name: "Remove side C?" });
  await expect(confirm.getByText("Remove side C and its sections and close-ups?")).toBeVisible();
  if (info.project.name === "phone-380") await expectNoSideScroll(page);
  await confirm.getByRole("button", { name: "Keep side C" }).click();
  await expect(confirm).toBeHidden();
  await expect(rec.getByRole("region", { name: "Side C" })).toBeVisible();
  const a = rec.getByRole("region", { name: "Side A" });
  await a.getByLabel("Name").fill("CLAUDE APP");
  await a.getByRole("button", { name: "Save side A" }).click();
  await expect(page.getByText("Side saved.")).toBeVisible();

  // A ready recording on side A with one section: length, delete countdown and the section list.
  const now = new Date().toISOString();
  const asset = crypto.randomUUID();
  const path = `projects/${id}/asset_original/${crypto.randomUUID()}.mp4`;
  await post("assets", [
    { id: asset, project_id: id, kind: "recording", source: "upload", title: "Run A", source_url: null, page_url: null, author: "", licence: "I have permission", licence_url: null, credit_line: "", width: 1920, height: 1080, duration_seconds: 42.5, fps: 30, sharpness: null, gate: "pass", gate_message: "", path, preview_path: null, cutout_path: null, card_path: null, crop: null, treatment: null, cutout_tolerance: 18, real_person_owner_supplied: false, private_data_checked_by: null, private_data_checked_at: now, auto_picked: false, for_scene_id: null, for_slot: null, fetch_state: "ready", fetch_error: null, job_id: null, proxy_key: null, created_by: null, created_at: now, updated_at: now },
  ]);
  await post("media_files", [{ id: crypto.randomUUID(), path, kind: "asset_original", retention: "working", project_id: id, bytes: 1000, content_type: "video/mp4", expires_at: new Date(Date.now() + 20 * 3600_000).toISOString(), deleted_at: null, created_at: now }]);
  const sides = (await (await request.get(`${FAKE_SUPABASE}/rest/v1/project_sides?project_id=eq.${id}&slot=eq.A`)).json()) as { id: string }[];
  const side = sides[0]!;
  await request.patch(`${FAKE_SUPABASE}/rest/v1/project_sides?id=eq.${side.id}`, { data: { asset_id: asset } });
  await post("recording_sections", [{ id: crypto.randomUUID(), side_id: side.id, name: "Step 3 — gears", t0: 14, t1: 21.5, sort: 0, created_at: now }]);
  await open(page, `/projects/${id}?tab=photos`);
  const a2 = page.getByTestId("recordings").getByRole("region", { name: "Side A" });
  await expect(a2.getByText("Length 0:42")).toBeVisible();
  await expect(a2.getByText(/Deleted in/)).toBeVisible();
  await expect(a2.getByText("Step 3 — gears")).toBeVisible();
  await expect(a2.getByText("Checked for private details")).toBeVisible();
  await a2.getByLabel("Section name").fill("Finished");
  await a2.getByLabel("Start").fill("0:30");
  await a2.getByLabel("End").fill("0:50");
  await a2.getByRole("button", { name: "Mark section" }).click();
  await expect(a2.getByText(/The end is after the recording ends/)).toBeVisible();
  await expectNoSideScroll(page);
});

test("maps: a quote card cannot be saved without its source; regions are picked from the list", async ({ page, request }, info) => {
  const { id } = await seedTimed(request, `Maps form ${info.project.name} ${process.env.E2E_FAKE_ROLE ?? "owner"}`, "the-vanishing-road", "maps", [
    { kind: "quote_card", description: "A quote", spec: { quote: "The road was older than every empire.", source: "Diary, 1902" } },
    { kind: "map_region", description: "The region", spec: { regions: ["Italy"], label: "Rome", view_to: "fit" } },
  ]);
  await open(page, `/projects/${id}?tab=scenes`);
  await page.getByTestId("scene-row").first().getByRole("button", { name: "Edit" }).click();
  const panel = page.getByRole("dialog", { name: "Scene 1" });
  await expect(panel.getByTestId("kind-form")).toBeVisible();
  await panel.getByLabel("Source line (required)").fill("");
  await expect(panel.getByTestId("form-problems")).toContainText("Source line is needed.");
  await expect(panel.getByRole("button", { name: "Save scene" })).toBeDisabled();
  await panel.getByLabel("Source line (required)").fill("Travel diary, 1902");
  await panel.getByRole("button", { name: "Save scene" }).click();
  await expect(page.getByText("Scene 1 saved.")).toBeVisible();

  await page.getByTestId("scene-row").nth(1).getByRole("button", { name: "Edit" }).click();
  const p2 = page.getByRole("dialog", { name: "Scene 2" });
  await p2.getByLabel("Countries and regions").fill("Kazakh");
  await p2.getByRole("option", { name: /Kazakhstan/ }).click();
  await expect(p2.getByRole("button", { name: "Remove Kazakhstan" })).toBeVisible();
  await expect(p2.getByText("Not connected yet").first()).toBeVisible();
  await expectNoSideScroll(page);
});
