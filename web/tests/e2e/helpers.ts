import { expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

export async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Signs in against the fake Supabase stand-in by setting its session cookie. */
export async function fakeSignIn(context: BrowserContext, baseURL: string) {
  const session = {
    access_token: "fake-access-token",
    refresh_token: "fake-refresh-token",
    token_type: "bearer",
    expires_in: 3600 * 24 * 365,
    expires_at: Math.floor(Date.now() / 1000) + 3600 * 24 * 365,
    user: { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "owner@example.com" },
  };
  const value = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");
  await context.addCookies([{ name: "sb-127-auth-token", value, url: baseURL }]);
}

export const FAKE_SUPABASE = "http://127.0.0.1:54399";

type SeedStep = { no: number; state: string; summary?: string | null; fail_what?: string | null; fail_try?: string | null; fail_count?: number };

/** Adds a project with its 13 steps to the fake Supabase. Returns the project id. */
export async function seedProject(
  request: APIRequestContext,
  opts: { title: string; channel: string; status: string; currentStep: number; steps?: SeedStep[]; updatedMinutesAgo?: number; script?: string },
): Promise<string> {
  const channel = await (await request.get(`${FAKE_SUPABASE}/__channel?slug=${opts.channel}`)).json();
  const id = crypto.randomUUID();
  const updated = new Date(Date.now() - (opts.updatedMinutesAgo ?? 120) * 60_000).toISOString();
  await request.post(`${FAKE_SUPABASE}/__seed`, {
    data: {
      table: "projects",
      rows: [
        {
          id,
          channel_id: channel.id,
          title: opts.title,
          start_mode: "script",
          look: channel.default_look,
          script_text: opts.script ?? "First paragraph here.\n\nSecond paragraph here.",
          script_version: 1,
          facts_already_fixed: "",
          planned_publish_at: null,
          status: opts.status,
          current_step: opts.currentStep,
          cover_path: null,
          is_test: false,
          music_enabled: false,
          archived_at: null,
          created_by: null,
          created_at: updated,
          updated_at: updated,
        },
      ],
    },
  });
  const steps = Array.from({ length: 13 }, (_, i) => {
    const s = opts.steps?.find((x) => x.no === i + 1);
    return {
      project_id: id,
      step_no: i + 1,
      state: s?.state ?? "todo",
      fail_count: s?.fail_count ?? 0,
      summary: s?.summary ?? null,
      fail_what: s?.fail_what ?? null,
      fail_try: s?.fail_try ?? null,
      skip_reason: null,
      updated_at: updated,
      updated_by: null,
    };
  });
  await request.post(`${FAKE_SUPABASE}/__seed`, { data: { table: "project_steps", rows: steps } });
  return id;
}
