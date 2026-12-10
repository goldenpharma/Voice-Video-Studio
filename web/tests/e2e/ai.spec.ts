import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, seedProject } from "./helpers";

// Phase 11 — AI pictures and clips. No RunPod key and no worker in these runs: every AI button says "Not connected yet",
// nothing is ever sent, and no paid call is made. People and animals in a prompt get no warning; a real product does.
test.skip(!process.env.E2E_FAKE_SUPABASE, "AI tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const isOwner = (process.env.E2E_FAKE_ROLE ?? "owner") === "owner";
const SENTENCES = ["The harbour woke before dawn.", "Waves broke on the old wall.", "Then the storm came."];
const STARTS = [0, 4, 9];
const PAUSES = [
  [3.8, 4.1],
  [8.7, 9.1],
];

async function seedPainted(request: APIRequestContext, title: string) {
  const id = await seedProject(request, { title, channel: "the-vanishing-road", status: "needs_approval", currentStep: 4, script: SENTENCES.join(" "), steps: [1, 2, 3].map((no) => ({ no, state: "done" })).concat([{ no: 4, state: "needs_owner" }]) });
  const now = new Date().toISOString();
  const post = (table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  const vo = crypto.randomUUID();
  await post("voiceovers", [{ id: vo, project_id: id, source: "upload", name: "voice.mp3", original_path: `projects/${id}/voiceover/x.mp3`, duration_seconds: 14, pauses: PAUSES, peaks: [], intake_status: "ok", intake_report: {}, job_id: null, accepted_by: null, accepted_at: now, is_current: true, created_at: now }]);
  await post("alignments", [
    {
      id: crypto.randomUUID(),
      project_id: id,
      voiceover_id: vo,
      script_version: 1,
      sentences: SENTENCES.map((text, k) => ({ i: k, para: 0, chapter_no: null, text, t0: STARTS[k], t1: (STARTS[k + 1] ?? 14) - 0.2, matched: true, words: text.split(" ").map((w, j) => [w, STARTS[k]! + j * 0.4, STARTS[k]! + j * 0.4 + 0.3]) })),
      match_percent: 95,
      unmatched_runs: [],
      overrides: {},
      pauses: PAUSES,
      duration_seconds: 14,
      srt: "",
      created_at: now,
    },
  ]);
  await post("chapters", [{ id: crypto.randomUUID(), project_id: id, no: 1, title: "The harbour", sentence_index: 0, t0: 0, source: "heading", created_at: now }]);
  const plan = crypto.randomUUID();
  await post("scene_plans", [
    { id: plan, project_id: id, version: 1, look: "painted", character_style: "none", status: "draft", summary_lines: [], counts: {}, notes: "", music_on: false, approved_counts: null, approved_look: null, approved_by: null, approved_at: null, changes_comment: null, job_id: null, created_by: null, created_at: now, updated_at: now },
  ]);
  const scenes = [
    { kind: "ai_picture", description: "The harbour at dawn", spec: { prompt: "an old fisherman and his dog on the harbour wall at dawn, gulls overhead", style: "dusk-cinema" } },
    { kind: "ai_clip", description: "Waves", spec: { prompt: "waves breaking on an old stone harbour wall", seconds: 5 } },
    { kind: "title_card", description: "The storm", spec: { big: "THE STORM" } },
  ];
  const bounds = [0, 3.98, 8.98, 14];
  await post(
    "scenes",
    scenes.map((s, k) => ({ id: crypto.randomUUID(), project_id: id, plan_id: plan, idx: k + 1, chapter_no: 1, t0: bounds[k], t1: bounds[k + 1], sentence_from: k, sentence_to: k, ...s, needs: k < 2 ? ["ai"] : [], asset_ids: [], prompt: (s.spec as { prompt?: string }).prompt ?? null, style_slug: null, spec_hash: "seed", thumb_path: null, updated_at: now, created_at: now })),
  );
  return id;
}

test("AI picture panel: 11 styles, no warning for people or animals, real products refused, Not connected without a RunPod key", async ({ page, request }, info) => {
  const id = await seedPainted(request, `AI picture ${info.project.name} ${process.env.E2E_FAKE_ROLE ?? "owner"}`);
  await open(page, `/projects/${id}?tab=scenes`);
  await page.getByTestId("scene-row").first().getByRole("button", { name: "Edit" }).click();
  const panel = page.getByRole("dialog", { name: "Scene 1" });
  const ai = panel.getByTestId("ai-panel");
  await expect(ai).toBeVisible();
  await expect(ai.getByRole("radiogroup", { name: "Picture style" }).getByRole("radio")).toHaveCount(11);
  await expect(ai.getByRole("radio", { name: "Dusk Cinema" })).toHaveAttribute("aria-checked", "true");
  await expect(ai.getByText("Not connected yet").first()).toBeVisible();
  await expect(ai.getByRole("button", { name: /Paint with AI/ })).toHaveCount(0);
  // People and animals: no line of any kind under the prompt.
  await expect(panel.getByText(/Real products must be real photos/)).toHaveCount(0);
  await expect(panel.getByText(/content rule/i)).toHaveCount(0);
  // A real phone model: the amber rule-2 line with "Switch this scene to a photo".
  await panel.getByLabel("AI picture prompt").fill("a Nokia 3310 lying on a wet harbour wall");
  await expect(panel.getByText(/Real products must be real photos, not AI/)).toBeVisible();
  await expect(panel.getByRole("button", { name: /Switch to (a )?photo/i }).first()).toBeVisible();
  await expect(ai.getByRole("combobox", { name: "Move" }).or(ai.getByLabel("Move"))).toBeVisible();
  await expectNoSideScroll(page);
});

test("AI clip panel: the per-video limit line, length 4–8 s and Not connected", async ({ page, request }, info) => {
  const id = await seedPainted(request, `AI clip ${info.project.name} ${process.env.E2E_FAKE_ROLE ?? "owner"}`);
  await open(page, `/projects/${id}?tab=scenes`);
  await page.getByTestId("scene-row").nth(1).getByRole("button", { name: "Edit" }).click();
  const panel = page.getByRole("dialog", { name: "Scene 2" });
  const ai = panel.getByTestId("ai-panel");
  await expect(ai.getByTestId("clip-count")).toHaveText("AI clips in this video: 0 of 1 allowed");
  await expect(ai.getByRole("link", { name: "Change limit" })).toHaveCount(isOwner ? 1 : 0);
  await expect(ai.getByLabel("Length").locator("option")).toHaveCount(5);
  await expect(ai.getByText("Not connected yet").first()).toBeVisible();
  await expect(ai.getByRole("button", { name: /Make AI clip/ })).toHaveCount(0);
  await expectNoSideScroll(page);
});

test("AI-painted look: the plan card shows the style and the estimate; the Build tab counts painted pictures", async ({ page, request }, info) => {
  const id = await seedPainted(request, `Painted look ${info.project.name} ${process.env.E2E_FAKE_ROLE ?? "owner"}`);
  await open(page, `/projects/${id}?tab=scenes`);
  await page.getByRole("button", { name: "Plan the whole video again" }).click();
  const box = page.getByTestId("painted-style");
  await expect(box.getByLabel("Painting style for the whole video")).toBeVisible();
  await expect(page.getByTestId("painted-estimate")).toHaveText(/^About 1 picture × ₹0\.50 = ₹0\.50\./);
  await expectNoSideScroll(page);

  await open(page, `/projects/${id}?tab=build`);
  await expect(page.getByTestId("ready-ai")).toContainText("AI pictures: 0 of 1 painted");
  await expect(page.getByTestId("ready-ai").getByText("Not connected yet").first()).toBeVisible();
  await expect(page.getByTestId("ready-ai-clips")).toContainText("scene 2");
  await expectNoSideScroll(page);
});

test("Styles page and AI settings are for the owner only", async ({ page }) => {
  await open(page, "/settings/styles");
  if (!isOwner) {
    await expect(page.getByText("Only the owner can open this page.")).toBeVisible();
    return;
  }
  await expect(page.getByRole("heading", { name: "Styles" })).toBeVisible();
  await expect(page.locator('[data-testid^="style-"]')).toHaveCount(11);
  await expect(page.getByTestId("style-paper-marker").getByRole("button", { name: "Reset to starting wording" })).toBeDisabled();
  await expectNoSideScroll(page);
  await open(page, "/settings?tab=budget");
  await expect(page.getByTestId("ai-settings")).toContainText("Paid attempts per video for clips");
  await open(page, "/settings?tab=keys");
  await expect(page.getByText("RunPod").first()).toBeVisible();
  await expectNoSideScroll(page);
});
