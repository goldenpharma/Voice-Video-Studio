import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, seedProject } from "./helpers";

test.skip(!process.env.E2E_FAKE_SUPABASE, "Research tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const post = (request: APIRequestContext, table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });

function row(id: string, title: string, views: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    title,
    channelTitle: "Phone Ghosts",
    channelId: "UCa",
    views,
    publishedAt: "2026-08-01T00:00:00Z",
    durationSeconds: 640,
    thumbnail: null,
    language: "en",
    competitor: false,
    close: false,
    dropReason: null,
    contentLabels: [],
    picked: false,
    ...extra,
  };
}

async function seedSession(request: APIRequestContext, topic: string): Promise<string> {
  const channel = await (await request.get(`${FAKE_SUPABASE}/__channel?slug=handset-graveyard`)).json();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const competitorLine = "The Storm was rushed out before the software was ready for anyone to use.";
  const state = {
    step: 1,
    results: [
      row("aaaaaaaaaa1", `${topic}: the full story`, 1240000, { competitor: true, close: true, picked: true }),
      row("aaaaaaaaaa2", "Old channel video", 900000, { dropReason: "Dropped: the channel is 7 years old (your rule: no older than 15 months)." }),
    ],
    coverage: "1 video already covers this closely.",
    searchedTopic: topic.toLowerCase(),
    searchedAt: now,
    angles: [],
    angle: "",
    titles: [
      { slot: "A", title: `Why the ${topic} Failed`, content_labels: [] },
      { slot: "B", title: "The Touchscreen That Sank BlackBerry", content_labels: [] },
      { slot: "C", title: "", content_labels: [] },
    ],
    preferred: "A",
    why: "A says the topic straight away.",
    targetMinutes: 10,
    part1: "",
    part2: "",
    script: `# The launch\nThe Storm was rushed out before the software was ready for anyone to use. It sold well for a month.`,
    facts: [{ claim: "Launched in November 2008", line: "It sold well for a month." }],
    similarity: {
      matches: [{ line_index: 0, line: "The Storm was rushed out before the software was ready for anyone to use.", competitor_line: competitorLine, video_id: "aaaaaaaaaa1", title: `${topic}: the full story`, percent: 100, run: 14 }],
      ignored: [],
      compared: 1,
      checkedAt: now,
    },
    jobs: {},
  };
  await post(request, "research_sessions", [{ id, channel_id: channel.id, project_id: null, topic, state, total_cost_usd: 0.12, created_by: null, created_at: now, updated_at: now }]);
  await post(request, "research_runs", [{ id: crypto.randomUUID(), session_id: id, project_id: null, kind: "search", input: { topic, topic_key: topic.toLowerCase() }, output: {}, status: "done", cost_usd: 0, created_at: now }]);
  await post(request, "competitor_videos", [
    { id: crypto.randomUUID(), channel_id: channel.id, session_id: id, youtube_video_id: "aaaaaaaaaa1", title: `${topic}: the full story`, channel_title: "Phone Ghosts", views: 1240000, published_at: "2026-08-01T00:00:00Z", duration_seconds: 640, picked: true, transcript: competitorLine, transcript_source: "pasted", drop_reason: null, created_at: now },
  ]);
  return id;
}

test("Research opens with channel chips, seven steps and the not-connected states", async ({ page }) => {
  await open(page, "/research?channel=handset-graveyard");
  await expect(page.getByRole("heading", { name: "Research", exact: true })).toBeVisible();
  await expect(page.getByText("Each step shows its cost before it runs.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Handset Graveyard" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByText(/Claude credit: \$[\d.]+ of \$[\d.]+ used/)).toBeVisible();
  // No Google key saved in the stand-in → the Search box is replaced by the grey card.
  await expect(page.getByText(/Not connected yet/).first()).toBeVisible();
  await expectNoSideScroll(page);

  await page.getByRole("button", { name: /Topic and angle/ }).click();
  await expect(page.getByText("Search YouTube first (step 1).")).toBeVisible();
  await page.getByRole("button", { name: /Create video/ }).click();
  await expect(page.getByText("Search YouTube first (step 1).")).toBeVisible();
  await expectNoSideScroll(page);

  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByRole("dialog", { name: /Past research/ })).toBeVisible();
});

test("a saved research shows results, the similarity rows side by side and the Create video rule", async ({ page, request }) => {
  const topic = `BlackBerry Storm ${test.info().project.name}`;
  const id = await seedSession(request, topic);
  await open(page, `/research?session=${id}`);

  await expect(page.getByText("1 video already covers this closely.")).toBeVisible();
  await expect(page.getByText("Already covered by a competitor").first()).toBeVisible();
  await expect(page.getByText("Dropped: the channel is 7 years old (your rule: no older than 15 months).")).toBeVisible();
  await expectNoSideScroll(page);

  await page.getByRole("button", { name: /Pick competitors/ }).click();
  await expect(page.getByText("Transcript ready (pasted)")).toBeVisible();
  await expect(page.getByText("Old channel video")).toHaveCount(0);

  await page.getByRole("button", { name: /Titles/ }).click();
  await expect(page.getByLabel(/Title A/)).toHaveValue(`Why the ${topic} Failed`);
  // Claude buttons are replaced by the grey card while the Claude key is missing.
  await expect(page.getByRole("button", { name: "Suggest 3 titles" })).toHaveCount(0);
  await expect(page.getByText(/Not connected yet/).first()).toBeVisible();

  await page.getByRole("button", { name: /Similarity check/ }).click();
  await expect(page.getByText("1 line is too close to a competitor")).toBeVisible();
  await expect(page.getByText("Your line", { exact: true })).toBeVisible();
  await expect(page.getByText("Competitor's line", { exact: true })).toBeVisible();
  await expect(page.getByText(/100% alike/)).toBeVisible();
  await expectNoSideScroll(page);

  await page.getByRole("button", { name: /Create video/ }).click();
  await expect(page.getByRole("button", { name: "Create video", exact: true })).toBeDisabled();
  await expect(page.getByText(/The script has \d+ words; this channel needs at least [\d,]+\./)).toBeVisible();
  await expectNoSideScroll(page);
});

test("Fact check panel on the Script tab: summary, pills, sources, re-record line and the step 1 rule", async ({ page, request }) => {
  const id = await seedProject(request, {
    title: `Fact check ${test.info().project.name}`,
    channel: "handset-graveyard",
    status: "draft",
    currentStep: 1,
    script: "The Storm came out in 2008. It sold one million units in a month. Then it vanished.",
  });
  const base = { project_id: id, finding: "", source_urls: [], suggested_line: "", applied: false, old_line: null, keep_reason: null, rerecord_needed: false, checked_by_human: null, human_note: null, checked_at: null, sentence_index: null, created_at: new Date().toISOString() };
  await post(request, "fact_items", [
    { ...base, id: crypto.randomUUID(), idx: 1, claim: "Came out in 2008", script_line: "The Storm came out in 2008.", status: "right", finding: "Released in November 2008.", source_urls: ["https://example.com/storm-launch"] },
    {
      ...base,
      id: crypto.randomUUID(),
      idx: 2,
      claim: "Sold one million units in a month",
      script_line: "It sold one million units in a month.",
      status: "wrong",
      finding: "The maker said 500,000 in the first month.",
      suggested_line: "It sold 500,000 units in its first month.",
      rerecord_needed: true,
    },
    { ...base, id: crypto.randomUUID(), idx: 3, claim: "It vanished by 2010", status: "unchecked" },
  ]);
  await open(page, `/projects/${id}?tab=script`);
  await expect(page.getByRole("heading", { name: "Fact check", exact: true })).toBeVisible();
  await expect(page.getByText("3 facts to check · 1 right · 1 wrong · 0 unclear · 1 not checked")).toBeVisible();
  await expect(page.getByText("Wrong", { exact: true })).toBeVisible();
  await expect(page.getByText("Not checked", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /example\.com\/storm-launch/ })).toBeVisible();
  await expect(page.getByText("Re-record this exact line:")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply to script" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark fact check done" })).toBeDisabled();
  await expect(page.getByText("1 fact is not checked yet.")).toBeVisible();
  await expectNoSideScroll(page);

  await page.getByRole("button", { name: "Add a fact" }).click();
  await page.getByLabel("The fact").fill("It cost $199 on contract");
  await page.getByRole("button", { name: "Add fact" }).click();
  await expect(page.getByText("4. It cost $199 on contract")).toBeVisible();
});
