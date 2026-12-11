import { expect, test } from "@playwright/test";
import { afterNavigation, expectNoSideScroll, fakeSignIn, FAKE_SUPABASE, open, withLock } from "./helpers";

// Runs only against the fake Supabase stand-in (E2E_FAKE_SUPABASE=1).
test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE === "editor", "Jobs tests need the fake Supabase stand-in (owner)");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("Jobs page: empty state, filters, not-connected card, no sideways scroll", async ({ page, request }) => {
  // The other screen width's run adds a running job to the same stand-in at the same time, so take turns on the
  // "running-jobs" lock; inside it, finish anything left running so the Running filter is really empty.
  await withLock(request, "running-jobs", async () => {
    await request.patch(`${FAKE_SUPABASE}/rest/v1/jobs?status=in.(queued,running)`, { data: { status: "done" } });
    await open(page, "/jobs?filter=running");
    await expect(page.getByRole("heading", { name: "Jobs", exact: true })).toBeVisible();
    await expect(page.getByText("Nothing is running.")).toBeVisible();
  });
  await expect(page.getByText("Not connected yet — add your key in Settings")).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Failed" })).toBeVisible();
  await expectNoSideScroll(page);
});

test("Jobs page shows a running job with its sentence and a failed one with what to try", async ({ page, request }, info) => {
  const tag = info.project.name;
  const now = new Date().toISOString();
  const base = {
    project_id: null,
    type: "system.ping",
    compute: "cpu",
    input: {},
    result: null,
    error_code: null,
    error_what: null,
    error_try: null,
    attempt: 1,
    last_seq: 1,
    compute_seconds: null,
    step_no: null,
    ledger_id: null,
    created_by: "10000000-0000-4000-8000-000000000001",
    created_at: now,
    started_at: now,
    last_heard_at: now,
    finished_at: null,
  };
  const runningId = crypto.randomUUID();
  // Holds the "running-jobs" lock while its running job exists (see the empty-state test), then finishes it.
  await withLock(request, "running-jobs", async () => {
    await request.post(`${FAKE_SUPABASE}/__seed`, {
      data: {
        table: "jobs",
        rows: [
          { ...base, id: runningId, title: `Making voice ${tag}`, status: "running", percent: 25, message: "Making voice — paragraph 3 of 12" },
          {
            ...base,
            id: crypto.randomUUID(),
            title: `Broken job ${tag}`,
            status: "failed",
            percent: 0,
            message: "The worker did not answer.",
            error_code: "worker_unreachable",
            error_what: "The worker did not answer.",
            error_try: "Try again in a minute. If it keeps failing, open Settings and press Test on the Worker card.",
            finished_at: now,
          },
          { ...base, id: crypto.randomUUID(), title: `Stopped job ${tag}`, status: "cancelled", percent: 10, message: "Stopped", finished_at: now },
        ],
      },
    });
    await open(page, "/jobs");
    const running = page.getByTestId("job-card").filter({ hasText: `Making voice ${tag}` });
    await expect(running.getByText("Making voice — paragraph 3 of 12")).toBeVisible();
    await expect(running.getByRole("button", { name: "Stop" })).toBeVisible();
    const failed = page.getByTestId("job-card").filter({ hasText: `Broken job ${tag}` });
    await expect(failed.getByText("Try this instead:", { exact: false })).toBeVisible();
    await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
    const stopped = page.getByTestId("job-card").filter({ hasText: `Stopped job ${tag}` });
    await expect(stopped.getByText("This job was stopped before it finished.")).toBeVisible();
    await expect(stopped.getByRole("button", { name: "Start again" })).toBeVisible();
    await expectNoSideScroll(page);

    await open(page, "/jobs?filter=failed");
    await expect(page.getByText(`Broken job ${tag}`)).toBeVisible();
    await expect(page.getByText(`Making voice ${tag}`)).toHaveCount(0);
    await request.patch(`${FAKE_SUPABASE}/rest/v1/jobs?id=eq.${runningId}`, { data: { status: "done" } });
  });
});

test("Settings worker card has a Test button that waits for the address and secret", async ({ page }) => {
  await open(page, "/settings?tab=keys");
  // The worker card is the first key card (Phase 4 added Test buttons to the voice key cards too).
  await expect(page.getByRole("button", { name: "Test" }).first()).toBeDisabled();
  await expect(page.getByText("Save the address and secret first.")).toBeVisible();
  await expectNoSideScroll(page);
});

test("sidebar links to Jobs", async ({ page }) => {
  await open(page, "/");
  if (page.viewportSize()!.width < 768) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: /^Jobs/ }).first().click();
  await afterNavigation(page, /\/jobs$/);
});
