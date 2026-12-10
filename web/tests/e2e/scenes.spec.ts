import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, seedProject } from "./helpers";

// Phase 7 — Scenes tab and STOP 1. Owner tests run in the normal pass; editor tests with E2E_FAKE_ROLE=editor.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Scenes tests need the fake Supabase stand-in");
const EDITOR = process.env.E2E_FAKE_ROLE === "editor";

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const SENTENCES = ["The Nextel phone used iDEN.", "It sold badly in its first year.", "Then the network closed.", "The end came fast."];
const STARTS = [0, 4, 9, 15];
const PAUSES = [
  [3.8, 4.1],
  [8.7, 9.1],
  [12, 12.6],
  [14.8, 15.1],
];

/** A video on the doodle channel with an accepted, timed voiceover (20 s, four sentences, two chapters). */
async function seedTimed(request: APIRequestContext, title: string, withPlan: boolean): Promise<string> {
  const id = await seedProject(request, {
    title,
    channel: "handset-graveyard",
    status: "needs_approval",
    currentStep: 4,
    script: SENTENCES.join(" "),
    steps: [
      { no: 1, state: "done" },
      { no: 2, state: "done" },
      { no: 3, state: "done" },
      { no: 4, state: "needs_owner" },
    ],
  });
  const now = new Date().toISOString();
  const post = (table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  const vo = crypto.randomUUID();
  await post("voiceovers", [{ id: vo, project_id: id, source: "upload", name: "voice.mp3", original_path: `projects/${id}/voiceover/x.mp3`, duration_seconds: 20, pauses: PAUSES, peaks: [], intake_status: "ok", intake_report: {}, job_id: null, accepted_by: null, accepted_at: now, is_current: true, created_at: now }]);
  await post("alignments", [
    {
      id: crypto.randomUUID(),
      project_id: id,
      voiceover_id: vo,
      script_version: 1,
      sentences: SENTENCES.map((text, k) => ({ i: k, para: 0, chapter_no: null, text, t0: STARTS[k], t1: (STARTS[k + 1] ?? 20) - 0.2, matched: true })),
      match_percent: 95,
      unmatched_runs: [],
      overrides: {},
      pauses: PAUSES,
      duration_seconds: 20,
      srt: "",
      created_at: now,
    },
  ]);
  await post("chapters", [
    { id: crypto.randomUUID(), project_id: id, no: 1, title: "The launch", sentence_index: 0, t0: 0, source: "heading", created_at: now },
    { id: crypto.randomUUID(), project_id: id, no: 2, title: "The fall", sentence_index: 2, t0: 9, source: "heading", created_at: now },
  ]);
  if (!withPlan) return id;
  const plan = crypto.randomUUID();
  await post("scene_plans", [
    {
      id: plan,
      project_id: id,
      version: 1,
      look: "doodle",
      character_style: "stick",
      status: "awaiting_owner",
      summary_lines: ["4 scenes for 0:20 — about one every 5 seconds.", "Look: Whiteboard doodle with stick figures.", "Ch 1 “The launch”: 2 scenes, mostly doodles and photos.", "Ch 2 “The fall”: 2 scenes, mostly doodles and text cards.", "1 scene uses real photos (1 still to find).", "Sound: whooshes on 1 scene. Music: off.", "Longest scene 6 s. Every change lands on a pause."],
      counts: {},
      notes: "",
      music_on: false,
      approved_counts: null,
      approved_look: null,
      approved_by: null,
      approved_at: null,
      changes_comment: null,
      job_id: null,
      created_by: null,
      created_at: now,
      updated_at: now,
    },
  ]);
  const doodle = (text: string) => ({ layout: "single", items: [{ type: "sprite", name: "phone", slot: 0 }], text: [{ text, role: "big" }] });
  const rows = [
    { t0: 0, t1: 3.98, s: 0, kind: "doodle", description: "Phone with iDEN label", spec: { ...doodle("iDEN"), sfx: [{ name: "whoosh", at: 0 }] }, needs: [] },
    { t0: 3.98, t1: 8.98, s: 1, kind: "photo_full", description: "Real Nextel phone photo", spec: { photo_query: "Nextel phone" }, needs: ["photo"] },
    { t0: 8.98, t1: 14.98, s: 2, kind: "doodle", description: "Network tower falls", spec: doodle("network closed"), needs: [] },
    { t0: 14.98, t1: 20, s: 3, kind: "text_card", description: "The end", spec: { text: [{ text: "The end", role: "big" }] }, needs: [] },
  ].map((r, k) => ({
    id: crypto.randomUUID(),
    project_id: id,
    plan_id: plan,
    idx: k + 1,
    chapter_no: k < 2 ? 1 : 2,
    t0: r.t0,
    t1: r.t1,
    sentence_from: r.s,
    sentence_to: r.s,
    kind: r.kind,
    description: r.description,
    spec: r.spec,
    needs: r.needs,
    asset_ids: [],
    prompt: null,
    style_slug: null,
    spec_hash: "seed",
    thumb_path: null,
    updated_at: now,
    created_at: now,
  }));
  await post("scenes", rows);
  return id;
}

test("owner reads the summary, filters the scenes and approves STOP 1", async ({ page, request }, info) => {
  test.skip(EDITOR, "owner test");
  const id = await seedTimed(request, `Scene plan ${info.project.name}`, true);
  await open(page, `/projects/${id}?tab=scenes`);
  const summary = page.getByRole("list", { name: "Plan summary" });
  await expect(summary.getByText("4 scenes for 0:20 — about one every 5 seconds.")).toBeVisible();
  await expect(page.getByText("0 scenes longer than 12 s")).toBeVisible();
  await expect(page.getByText("0 cuts off a pause")).toBeVisible();
  await expect(page.getByText("AI clips 0 of 1 allowed")).toBeVisible();
  await expect(page.getByText("Content check: clear")).toBeVisible();
  await expect(page.getByTestId("scene-row")).toHaveCount(4);
  await expect(page.getByText("0:00–0:03 · 4.0 s")).toBeVisible();
  await expect(page.getByText("It sold badly in its first year.")).toBeVisible();
  await expect(page.getByText("Needs photo")).toBeVisible();
  await expectNoSideScroll(page);
  // Tapping a "Needs …" label opens that scene's edit panel (phones have no hover).
  await page.getByRole("button", { name: /^Needs photo — edit scene \d+$/ }).click();
  const panel = page.getByRole("dialog", { name: /^Scene \d+$/ });
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  await page.getByRole("button", { name: "Photos", exact: true }).click();
  await expect(page.getByTestId("scene-row")).toHaveCount(1);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.getByTestId("scene-row")).toHaveCount(4);

  await page.getByRole("button", { name: "Approve scene plan" }).click();
  await expect(page.getByText("Scene plan approved.")).toBeVisible();
  await expect(page.getByText("Step 4 done")).toBeVisible();
  await expectNoSideScroll(page);
});

test("owner edits a scene: a gambling word is blocked, a person and a dog are fine", async ({ page, request }, info) => {
  test.skip(EDITOR, "owner test");
  const id = await seedTimed(request, `Scene edit ${info.project.name}`, true);
  await open(page, `/projects/${id}?tab=scenes`);
  await page.getByTestId("scene-row").first().getByRole("button", { name: "Edit" }).click();
  const panel = page.getByRole("dialog", { name: "Scene 1" });
  await panel.getByLabel("On-screen text (one line each)").fill("Win at the casino");
  await expect(panel.getByText(/This mentions gambling/)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save scene" })).toBeDisabled();
  await panel.getByLabel("Kind").selectOption("ai_picture");
  await panel.getByLabel("AI picture prompt").fill("a man and his dog waiting at a bus stop");
  await panel.getByLabel("On-screen text (one line each)").fill("iDEN");
  await expect(panel.getByText(/This mentions/)).toHaveCount(0);
  await panel.getByRole("button", { name: "Save scene" }).click();
  await expect(page.getByText("Scene 1 saved.")).toBeVisible();
  await expect(page.getByTestId("scene-row").first().getByText("AI picture")).toBeVisible();
});

test("without a plan: cost-free start by hand when Claude is not connected", async ({ page, request }, info) => {
  test.skip(EDITOR, "owner test");
  const id = await seedTimed(request, `Scenes by hand ${info.project.name}`, false);
  await open(page, `/projects/${id}?tab=scenes`);
  await expect(page.getByRole("heading", { name: "Plan the scenes" })).toBeVisible();
  await expect(page.getByLabel("Stick figures")).toBeChecked();
  await expect(page.getByText("AI clips allowed in this video: 1")).toBeVisible();
  await expect(page.getByText(/Not connected yet/).first()).toBeVisible();
  await expectNoSideScroll(page);
  await page.getByRole("button", { name: "Start by hand" }).click();
  await expect(page.getByText("Started by hand: 4 scenes, one per sentence.")).toBeVisible();
  await expect(page.getByTestId("scene-row")).toHaveCount(4);
  await expect(page.getByRole("list", { name: "Plan summary" }).getByText("4 scenes for 0:20 — about one every 5 seconds.")).toBeVisible();
});

test("editor sees the approve buttons greyed with 'Waiting for the owner'", async ({ page, request }, info) => {
  test.skip(!EDITOR, "editor test");
  const id = await seedTimed(request, `Scenes editor ${info.project.name}`, true);
  await open(page, `/projects/${id}?tab=scenes`);
  await expect(page.getByRole("button", { name: "Approve scene plan" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Ask for changes" })).toBeDisabled();
  await expect(page.getByText("Waiting for the owner", { exact: true })).toBeVisible();
  await expectNoSideScroll(page);
});
