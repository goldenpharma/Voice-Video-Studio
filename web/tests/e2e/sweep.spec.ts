import { expect, test, type Page } from "@playwright/test";
import { fakeSignIn, open, seedProject } from "./helpers";

// Phase 17 task 9: the whole-app sweep against docs/skill-refs/ui-checklist.md, at 380 px and 1280 px, dark and light:
// every screen has a heading, no sideways scroll, no developer words on screen (undefined, null, NaN, [object Object],
// Invalid Date, JSON) and, on the phone, every button, select and text box is at least 44 px tall.
test.skip(!process.env.E2E_FAKE_SUPABASE, "The sweep needs the fake Supabase stand-in");

const ROLE = process.env.E2E_FAKE_ROLE ?? "owner";
const STATIC = [
  "/",
  "/projects/new",
  "/voice",
  "/voices",
  "/voices/new",
  "/research",
  "/shorts",
  "/edit-by-text",
  "/channels",
  "/channels/handset-graveyard",
  "/assets",
  "/media",
  "/schedule",
  "/usage",
  "/jobs",
  "/settings",
  "/settings?tab=keys",
  "/settings?tab=budget",
  "/settings?tab=team",
  "/settings?tab=files",
  "/settings?tab=about",
  "/settings/styles",
  "/settings/self-test",
];
const PROJECT_TABS = ["overview", "script", "voice", "scenes", "photos", "build", "check", "upload"];
const BAD_WORDS = /\bundefined\b|\bnull\b|\bNaN\b|\[object Object\]|Invalid Date|\bJSON\b/;

async function problemsOn(page: Page, phone: boolean): Promise<string[]> {
  return page.evaluate(
    ({ phone, bad }) => {
      const out: string[] = [];
      const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      if (over > 0) out.push(`scrolls sideways by ${over}px`);
      if (!document.querySelector("h1")) out.push("no page heading");
      const text = document.querySelector("main")?.innerText ?? document.body.innerText;
      const m = text.match(new RegExp(bad));
      if (m) out.push(`shows "${m[0]}"`);
      if (phone) {
        const els = document.querySelectorAll<HTMLElement>("main button, main select, main input[type=text], main input[type=search], main input[type=email], main input[type=number], main input:not([type]), main textarea, main [role=tab], main [role=button]");
        for (const el of els) {
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          if (!r.width || !r.height || style.visibility === "hidden" || el.closest("[hidden],[aria-hidden=true]")) continue;
          if (r.height < 43.5) out.push(`small tap target (${Math.round(r.height)}px): ${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.innerText ?? "").trim().slice(0, 40)}"`);
        }
      }
      return out;
    },
    { phone, bad: BAD_WORDS.source },
  );
}

for (const theme of ["dark", "light"] as const) {
  test(`sweep: every screen, ${theme} theme`, async ({ page, context, baseURL, request }, info) => {
    test.setTimeout(240_000);
    await fakeSignIn(context, baseURL!);
    await context.addInitScript((t) => window.localStorage.setItem("dhamaka-theme", t), theme);
    const id = await seedProject(request, { title: `Sweep ${theme} ${info.project.name}`, channel: "handset-graveyard", status: "in_progress", currentStep: 3, steps: [{ no: 1, state: "done", summary: "Facts checked" }, { no: 2, state: "done" }] });
    const urls = [...STATIC, ...PROJECT_TABS.map((t) => `/projects/${id}?tab=${t}`), `/projects/${id}/editor`];
    const phone = info.project.name.startsWith("phone");
    const found: string[] = [];
    for (const url of urls) {
      await open(page, url);
      expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(theme === "dark");
      for (const p of await problemsOn(page, phone)) found.push(`${url} — ${p}`);
    }
    expect(found, `${ROLE}, ${theme}`).toEqual([]);
  });
}
