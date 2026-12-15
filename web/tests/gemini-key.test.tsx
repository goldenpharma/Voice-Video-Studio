// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { SECRET_NAMES, KEY_CARDS, isSecretName } from "@/lib/secret-names";
import { geminiKeyFrom, geminiRefusalText, googleErrorWords } from "@/lib/gemini-key-core";

// Auto video A4: the optional Gemini key — its name, its Settings card, the key the photo check uses, plain refusals.

let statuses: { name: string; connected: boolean }[] = [];
const secretValues: Record<string, string> = {};
vi.mock("@/lib/secrets", () => ({ secretStatus: vi.fn(async () => statuses), getSecret: vi.fn(async (n: string) => secretValues[n] ?? null) }));
let role: "owner" | "editor" = "owner";
vi.mock("@/lib/auth", () => {
  class ForbiddenError extends Error {}
  return {
    ForbiddenError,
    requireOwner: vi.fn(async () => {
      if (role !== "owner") throw new ForbiddenError("owner only");
      return { id: "m1", role: "owner" };
    }),
  };
});

beforeEach(() => {
  statuses = [];
  for (const k of Object.keys(secretValues)) delete secretValues[k];
  role = "owner";
});

describe("the Gemini key name", () => {
  it("is in the list of keys the owner can save, with its own optional card", () => {
    expect(SECRET_NAMES).toContain("gemini_api_key");
    expect(isSecretName("gemini_api_key")).toBe(true);
    const card = KEY_CARDS.find((c) => c.id === "gemini")!;
    expect(card.title).toBe("Gemini key (optional)");
    expect(card.fields.map((f) => f.name)).toEqual(["gemini_api_key"]);
  });

  it("the migration's list matches the app's list", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const sql = readFileSync(join(__dirname, "../../supabase/migrations/20261215000700_studio_gemini_key.sql"), "utf8");
    for (const n of SECRET_NAMES) expect(sql).toContain(`'${n}'`);
  });
});

describe("which key the photo check uses", () => {
  it("prefers the Gemini key, falls back to the Google key, else none", () => {
    expect(geminiKeyFrom([{ name: "google_api_key", connected: true }, { name: "gemini_api_key", connected: true }])).toBe("gemini_api_key");
    expect(geminiKeyFrom([{ name: "google_api_key", connected: true }, { name: "gemini_api_key", connected: false }])).toBe("google_api_key");
    expect(geminiKeyFrom([{ name: "gemini_api_key", connected: true }])).toBe("gemini_api_key");
    expect(geminiKeyFrom([])).toBeNull();
  });
});

describe("Google's refusals in plain words", () => {
  const err = (reason: string, status = "PERMISSION_DENIED") => ({ error: { status, message: "secret project 999", details: [{ reason }] } });
  it.each([
    ["API_KEY_SERVICE_BLOCKED", "Your Google key is limited to some Google services. In Google Cloud → APIs & Services → Credentials → this key → API restrictions, add 'Generative Language API', or add a separate Gemini key (from Google AI Studio) in Settings → Keys."],
    ["API_KEY_HTTP_REFERRER_BLOCKED", "Your Google key only works from certain websites."],
    ["API_KEY_IP_ADDRESS_BLOCKED", "Your Google key only works from certain IP addresses"],
    ["SERVICE_DISABLED", "Gemini is switched off for this key's project."],
    ["API_KEY_INVALID", "Google says this key is not valid."],
  ])("%s", (reason, words) => {
    const t = geminiRefusalText(403, err(reason));
    expect(t).toContain(words);
    expect(t).not.toContain("999");
  });

  it("reads only known words and drops the 'add a Gemini key' advice when the Gemini key is the one refused", () => {
    expect(googleErrorWords({ error: { status: "WHATEVER", details: [{ reason: "NEW_THING" }] } })).toEqual({ status: "", reason: "" });
    expect(geminiRefusalText(403, null)).toContain("Google refused this key for Gemini (403)");
    const own = geminiRefusalText(403, err("API_KEY_SERVICE_BLOCKED"), "gemini_api_key");
    expect(own).toMatch(/^Your Gemini key is limited/);
    expect(own).not.toContain("add a separate Gemini key");
  });
});

describe("Settings → Keys → Gemini → Test", () => {
  it("is owner only", async () => {
    role = "editor";
    const { testGeminiKeyAction } = await import("@/app/(app)/settings/gemini-key-actions");
    expect(await testGeminiKeyAction()).toMatchObject({ ok: false, error: "Only the owner can do this." });
  });

  it("tests the Gemini key in a header and says which key the photo check uses", async () => {
    statuses = [{ name: "gemini_api_key", connected: true }, { name: "google_api_key", connected: true }];
    secretValues.gemini_api_key = "gem-key-1234";
    const { testGeminiKey } = await import("@/lib/gemini-key");
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    const r = await testGeminiKey(f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, message: "Gemini answered. The photo check will use your Gemini key." });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("gem-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("gem-key-1234");
  });

  it("says the exact fix when Google refuses the key", async () => {
    statuses = [{ name: "google_api_key", connected: true }];
    secretValues.google_api_key = "goog-key";
    const { testGeminiKey } = await import("@/lib/gemini-key");
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { status: "PERMISSION_DENIED", details: [{ reason: "API_KEY_SERVICE_BLOCKED" }] } }), { status: 403 }));
    const r = await testGeminiKey(f as unknown as typeof fetch);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("Your Google key is limited to some Google services");
  });

  it("shows Not connected yet without any key", async () => {
    const { testGeminiKey } = await import("@/lib/gemini-key");
    expect(await testGeminiKey(vi.fn() as unknown as typeof fetch)).toEqual({ ok: false, message: "Not connected yet — add your key in Settings" });
  });
});

describe("the Gemini card on Settings → Keys", () => {
  it("shows the key masked and a Test button that works with either key", async () => {
    const { KeysTab } = await import("@/app/(app)/settings/KeysTab");
    render(<KeysTab statuses={[{ name: "gemini_api_key", connected: true, last4: "abcd", savedAt: null }]} />);
    const card = document.getElementById("key-card-gemini")!;
    expect(card.textContent).toContain("Gemini key (optional)");
    expect(card.textContent).toContain("••••••••abcd");
    expect(card.textContent).not.toMatch(/gem-key/);
    const tests = [...card.querySelectorAll("button")].filter((b) => b.textContent === "Test");
    expect(tests).toHaveLength(1);
    expect(tests[0]!.hasAttribute("disabled")).toBe(false);
    expect(screen.getAllByText("Gemini key").length).toBeGreaterThan(0);
  });
});
