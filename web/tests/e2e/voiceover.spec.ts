import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, seedProject, open } from "./helpers";

test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE === "editor", "Voiceover tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const SENTENCES = [
  "Chapter 1: The start.",
  "In 2003 the phone went on sale across America.",
  "Everyone wanted one for about a year.",
  "Then the network shut down overnight.",
  "Nobody saw it coming.",
  "Today it is a museum piece.",
];

async function seed(request: APIRequestContext, title: string): Promise<{ id: string; vo: string }> {
  const id = await seedProject(request, {
    title,
    channel: "the-vanishing-road",
    status: "working",
    currentStep: 2,
    steps: [{ no: 1, state: "done", summary: "No facts to fix" }],
    script: SENTENCES.slice(1).join(" "),
  });
  const vo = crypto.randomUUID();
  const path = `projects/${id}/voiceover/${crypto.randomUUID()}.mp3`;
  const expires = new Date(Date.now() + 20 * 3600_000).toISOString();
  const post = (table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  await post("media_files", [{ id: crypto.randomUUID(), path, kind: "voiceover", bytes: 4096, content_type: "audio/mpeg", project_id: id, expires_at: expires, deleted_at: null, created_at: new Date().toISOString() }]);
  await post("voiceovers", [
    {
      id: vo,
      project_id: id,
      source: "upload",
      take_id: null,
      name: "voice.mp3",
      original_path: path,
      wav_path: null,
      duration_seconds: 75,
      lufs: -17.4,
      true_peak_db: -2.1,
      clip_points: [],
      long_silences: [{ start: 31, end: 34.2, seconds: 3.2, where: "inside" }],
      pauses: [[11.5, 12.1], [24, 24.6], [31, 34.2], [47, 47.5], [60, 60.5]],
      peaks: Array.from({ length: 60 }, (_, k) => 0.2 + ((k * 37) % 10) / 14),
      intake_status: "warn",
      intake_report: { minSeconds: 60, channelName: "The Vanishing Road", aligned: true, matchPercent: 92, heardPercent: 96, unmatchedRuns: [] },
      job_id: null,
      accepted_by: null,
      accepted_at: null,
      is_current: true,
      created_by: null,
      created_at: new Date().toISOString(),
    },
  ]);
  const starts = [0, 12, 24.5, 34.1, 47.4, 60.4];
  await post("alignments", [
    {
      id: crypto.randomUUID(),
      project_id: id,
      voiceover_id: vo,
      script_version: 1,
      sentences: SENTENCES.slice(1).map((text, k) => ({ i: k, para: 0, chapter_no: null, text, t0: starts[k], t1: starts[k + 1] ?? 75, matched: true, in_pause: k !== 2, words: [[text.split(" ")[0], starts[k]! + 0.2, starts[k]! + 0.6]] })),
      match_percent: 92,
      unmatched_runs: [],
      overrides: {},
      pauses: [[11.5, 12.1], [24, 24.6], [31, 34.2], [47, 47.5], [60, 60.5]],
      duration_seconds: 75,
      srt: "1\n00:00:00,200 --> 00:00:02,000\nIn 2003 the phone went on sale across America.\n",
      created_at: new Date().toISOString(),
    },
  ]);
  await post("chapters", [{ id: crypto.randomUUID(), project_id: id, no: 1, title: "The start", sentence_index: 0, t0: 0, source: "heading", created_at: new Date().toISOString() }]);
  await post("subtitle_texts", [
    {
      project_id: id,
      clean_text: SENTENCES.slice(1).join(" "),
      issues: [
        { kind: "fixed", text: "UK spelling fixed: colour → color" },
        { kind: "kept", text: "Numbers kept as written in the script." },
      ],
      edited_by: null,
      updated_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    },
  ]);
  return { id, vo };
}

test("voice tab shows the five-row check and accepting needs the listened tick", async ({ page, request }, info) => {
  const { id } = await seed(request, `Check card ${info.project.name}`);
  await open(page, `/projects/${id}?tab=voice`);
  const card = page.getByRole("main").getByTestId("voiceover-check");
  await expect(card).toBeVisible();
  await expect(card.locator("[data-testid^=check-row-]")).toHaveCount(5);
  await expect(card.getByTestId("check-row-silences")).toHaveAttribute("data-level", "warn");
  await expect(card.getByText("3.2 s of silence at 0:31")).toBeVisible();
  await expect(card.getByText("−17.4 LUFS (will be evened out in the final video)")).toBeVisible();
  await expectNoSideScroll(page);
  // The voiceover can be saved as a file, to use in any other platform.
  await expect(page.getByTestId("voiceover-download")).toBeVisible();
  const accept = page.getByRole("button", { name: "Accept voiceover" });
  await expect(accept).toBeDisabled();
  await page.getByRole("checkbox", { name: "I have listened to these" }).check();
  await accept.click();
  await expect(page.getByText(/Voiceover is 1:15, 1 item listened to and accepted/).first()).toBeVisible();
});

test("script tab shows sentence times, chapters, the chapter rule and the transcript in three parts", async ({ page, request }, info) => {
  const { id } = await seed(request, `Timings ${info.project.name}`);
  await open(page, `/projects/${id}?tab=script`);
  const timings = page.getByRole("main").getByTestId("timings-panel");
  await expect(timings.getByTestId("timing-row")).toHaveCount(5);
  await expect(timings.getByTestId("chapter-check")).toHaveAttribute("data-ok", "no");
  await expect(timings.getByText("1 chapter. First is 0:00. Shortest is 1:15.")).toBeVisible();
  await expect(timings.getByText("Matched 92% of words — good enough to time every sentence.")).toBeVisible();
  // The worker found no pause near sentence 3's first word (rule 17): say so instead of "every cut lands on a pause".
  await expect(timings.getByTestId("pause-line")).toHaveText("1 cut is not on a pause yet.");
  await expect(timings.getByTestId("timing-row").nth(2).getByText("(no pause here — use the arrows)")).toBeVisible();
  await expect(timings.getByText("(no pause here — use the arrows)")).toHaveCount(1);
  await timings.getByRole("button", { name: "Make this a chapter start" }).nth(1).click();
  await expect(timings.getByText(/^2 chapters\./)).toBeVisible();
  await timings.getByRole("button", { name: "Make this a chapter start" }).nth(2).click();
  await expect(timings.getByTestId("chapter-check")).toHaveAttribute("data-ok", "yes");
  await expect(timings.getByTestId("chapter-row")).toHaveCount(3);
  // Fix 23: a typed chapter title is kept when the box loses focus (no Enter, no button), and after a reload.
  const second = timings.getByRole("textbox", { name: "Chapter 2 title" });
  await second.fill("The taco phone");
  await timings.getByText(/^3 chapters\./).click();
  await expect(page.getByText("Chapter title saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("main").getByTestId("timings-panel").getByRole("textbox", { name: "Chapter 2 title" })).toHaveValue("The taco phone");

  const transcript = page.getByRole("main").getByTestId("transcript-panel");
  await expect(transcript.getByText("UK spelling fixed: colour → color")).toBeVisible();
  await expect(transcript.getByRole("button", { name: "Copy part 3 of 3" })).toBeVisible();
  await expect(transcript.getByRole("button", { name: "Download .txt" })).toBeVisible();
  await expectNoSideScroll(page);
  await transcript.getByRole("button", { name: "Mark step 3 done" }).click();
  await expect(transcript.getByText("Step 3 done")).toBeVisible();
});

test("build tab shows four caption styles, burn-in off, and downloads", async ({ page, request }, info) => {
  const { id } = await seed(request, `Captions ${info.project.name}`);
  await open(page, `/projects/${id}?tab=build`);
  const card = page.getByRole("main").getByTestId("captions-card");
  await expect(card.locator("[data-testid^=caption-style-]")).toHaveCount(4);
  await expect(card.getByTestId("burn-switch")).not.toBeChecked();
  await expect(card.getByRole("button", { name: "Download SRT" })).toBeEnabled();
  await expect(card.getByText("Free")).toBeVisible();
  await expectNoSideScroll(page);
  await card.getByTestId("caption-style-bold-pop").click();
  await card.getByRole("button", { name: "Save caption choice" }).click();
  await expect(page.getByText("Caption choice saved.")).toBeVisible();
  const download = page.waitForEvent("download");
  await card.getByRole("button", { name: "Download SRT" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.srt$/);
});

test("without a voiceover the captions card asks for the check first", async ({ page, request }, info) => {
  const id = await seedProject(request, { title: `No voice ${info.project.name}`, channel: "the-vanishing-road", status: "draft", currentStep: 1 });
  await open(page, `/projects/${id}?tab=build`);
  await expect(page.getByRole("main").getByTestId("captions-not-ready")).toHaveText("Check the voiceover first.");
  await expect(page.getByRole("button", { name: "Download SRT" })).toBeDisabled();
  await open(page, `/projects/${id}?tab=script`);
  await expect(page.getByRole("main").getByTestId("timings-panel").getByText(/Check the voiceover first/)).toBeVisible();
  await expectNoSideScroll(page);
});
