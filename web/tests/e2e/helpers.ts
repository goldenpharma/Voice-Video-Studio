import { expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

/**
 * Waits until the page is really ready to use: every streamed part of the page has been revealed and React has
 * hydrated it. `page.goto` only waits for the `load` event, which can come before that:
 * - React 19 reveals streamed Suspense content on a short timer (up to 300 ms), so for a moment the page text can
 *   exist twice: the server copy in a hidden `<div id="S:…">` and, if React already rendered that part itself, a
 *   visible copy. Locators then match two elements ("strict mode violation"). (The route-wide `loading.tsx` that
 *   streamed every page this way was removed in the tidy-up pass; this guard stays for any Suspense a page adds.)
 * - Before hydration, buttons and menus have no click handlers and typed text can be reset, so a click or fill is lost.
 */
export async function waitForApp(page: Page) {
  await page.waitForFunction(() => {
    if (document.querySelector('div[hidden][id^="S:"]')) return false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const d = (n as Comment).data;
      if (d === "$?" || d === "$~") return false; // a Suspense boundary still waiting or waiting to be revealed
    }
    const root = document.querySelector("main") ?? document.body;
    const all = root.querySelectorAll("*");
    const probes = [root.firstElementChild, all[all.length - 1]].filter(Boolean) as Element[];
    return probes.every((el) => Object.keys(el).some((k) => k.startsWith("__reactFiber$")));
  });
}

/** Opens a page and waits until it is revealed and hydrated (see waitForApp). */
export async function open(page: Page, url: string) {
  await page.goto(url);
  await waitForApp(page);
}

/** Reloads and waits until the page is revealed and hydrated. */
export async function reload(page: Page) {
  await page.reload();
  await waitForApp(page);
}

/**
 * After a click that navigates (a link, a server action that redirects): waits for the new URL and the new page to be
 * ready. A navigation is a server round trip (the page is rendered on the server), so it is waited for with the
 * navigation timeout like page.goto — not the 5-second assertion timeout, which a busy machine running several
 * browsers at once can exceed (the Phase 9 "home phone test flaked once": the click was not lost, the server render
 * of the next page took longer than 5 s under load).
 */
export async function afterNavigation(page: Page, url: RegExp) {
  await page.waitForURL(url);
  await waitForApp(page);
}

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

/**
 * Runs `fn` while holding a named lock in the fake Supabase. The phone and desktop runs share one in-memory store,
 * so tests that read or change store-wide state (like "what is running") take turns instead of racing.
 */
export async function withLock<T>(request: APIRequestContext, name: string, fn: () => Promise<T>): Promise<T> {
  await request.post(`${FAKE_SUPABASE}/__lock?name=${name}&op=acquire`, { timeout: 60_000 });
  try {
    return await fn();
  } finally {
    await request.post(`${FAKE_SUPABASE}/__lock?name=${name}&op=release`);
  }
}
