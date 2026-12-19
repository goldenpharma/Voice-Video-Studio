import { expect, test } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, seedProject } from "./helpers";

// Auto video A1: the "New video from prompt" form and a run page, at 380 px and 1280 px. Nothing is started for real.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Auto video tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const isOwner = (process.env.E2E_FAKE_ROLE ?? "owner") === "owner";

test("New video from prompt: the owner sees the form with the spend limit; an editor is told only the owner can start", async ({ page }) => {
  await open(page, "/auto/new");
  await expect(page.getByRole("heading", { name: "New video from prompt", exact: true })).toBeVisible();
  if (isOwner) {
    await expect(page.getByRole("textbox", { name: "Your idea" })).toBeVisible();
    await expect(page.getByText("Spend limit for this video")).toBeVisible();
    await expect(page.getByText("Free voice")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
  } else {
    await expect(page.getByText("Only the owner can start an automatic video.")).toBeVisible();
  }
  await expectNoSideScroll(page);
});

test("A stopped run shows its steps, what failed, what to try and the spend", async ({ page, request }, info) => {
  const title = `Every failed LG phone ${info.project.name}`;
  const projectId = await seedProject(request, { title, channel: "handset-graveyard", status: "draft", currentStep: 1 });
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  await request.post(`${FAKE_SUPABASE}/__seed`, {
    data: {
      table: "auto_runs",
      rows: [
        {
          id: runId,
          project_id: projectId,
          prompt: "Every failed LG phone explained",
          options: { channel_id: "x", target_minutes: 10, voice_id: null, look: "doodle", music_on: false },
          status: "failed",
          stage: "script",
          stage_attempt: 3,
          stage_job_id: null,
          stage_started_at: null,
          stage_detail: {},
          cap_inr: 500,
          fail_what: "Writing the script: This stage is not built yet",
          fail_try: "Finish this step by hand in the video for now.",
          lease_until: null,
          created_by: "10000000-0000-4000-8000-000000000001",
          created_at: now,
          updated_at: now,
          finished_at: null,
        },
      ],
    },
  });
  await request.post(`${FAKE_SUPABASE}/__seed`, {
    data: { table: "auto_run_events", rows: [{ id: crypto.randomUUID(), run_id: runId, at: now, stage: "script", kind: "fail", message: "Stopped after 3 tries.", created_at: now }] },
  });

  await open(page, `/auto/${runId}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("Writing the script: This stage is not built yet")).toBeVisible();
  await expect(page.getByText(/Try this instead: Finish this step by hand/)).toBeVisible();
  if (isOwner) await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  else await expect(page.getByText("Waiting for the owner.")).toBeVisible();
  await expect(page.getByText("Spent so far")).toBeVisible();
  await expect(page.getByText("Stopped after 3 tries.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the video" })).toBeVisible();
  await expectNoSideScroll(page);

  await open(page, "/auto");
  await expect(page.getByRole("link", { name: `Open ${title}` })).toBeVisible();
  await expectNoSideScroll(page);
});
