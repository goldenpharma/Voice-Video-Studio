import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import type { Member } from "@/lib/members";
import type { VoiceCard } from "@/lib/voices";
import { NO_FILTER, accentsOf, filterVoices, unconnectedPaid } from "@/lib/voice-filters";

let db: FakeDb;
let saved: Record<string, string | null>;
let spentInr = 0;
const started: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({
  getSettings: vi.fn(async () => ({ budget_cap_inr: 10, budget_warn_percent: 80, usd_inr_rate: 95, confirm_cost_over_inr: 50, claude_cap_usd: 100, working_files_keep_hours: 24 })),
}));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => Object.entries(saved).map(([name, v]) => ({ name, connected: Boolean(v), last4: null, savedAt: null }))),
}));
vi.mock("@/lib/jobs", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    startJob: vi.fn(async (req: Record<string, unknown>) => {
      started.push(req);
      return { ok: true, jobId: `job-${started.length}`, sent: true };
    }),
  };
});

const lib = await import("@/lib/voice-library");
const { onPreviewComplete } = await import("@/lib/voice-jobs");

const OWNER: Member = { id: "m-owner", email: "o@x.com", display_name: "Sidfiy", role: "owner", user_id: "u1", active: true };
const KOKORO = "aaaaaaaa-0000-4000-8000-000000000001";
const SARVAM = "aaaaaaaa-0000-4000-8000-000000000002";

function row(id: string, provider: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    provider,
    provider_voice_id: `${provider}-v`,
    name: provider,
    style: "",
    accent: "American",
    language: provider === "sarvam" ? "ta" : "en-US",
    category: "Documentary",
    is_paid: provider === "sarvam" || provider === "elevenlabs",
    is_clone: false,
    sample_path: null,
    preview_path: null,
    consent_text: null,
    consent_by: null,
    consent_at: null,
    default_settings: {},
    enabled: true,
    created_by: null,
    created_at: "2026-12-09T00:00:00Z",
    ...extra,
  };
}

beforeEach(() => {
  db = new FakeDb();
  saved = { worker_url: "https://w", worker_shared_secret: "s".repeat(64) };
  spentInr = 0;
  started.length = 0;
  db.rows("voices").push(row(KOKORO, "kokoro"), row(SARVAM, "sarvam"));
  db.rows("price_table").push({ key: "sarvam.tts", price_inr: 0.0015, price_usd: null, free_units_per_month: 0 });
  db.rpcHandlers.month_spend = () => spentInr;
});

describe("filters", () => {
  const card = (p: Partial<VoiceCard>): VoiceCard => ({
    id: p.name ?? "x",
    provider: "kokoro",
    name: "Heart",
    style: "Warm",
    accent: "American",
    language: "en-US",
    category: "Documentary",
    isPaid: false,
    isClone: false,
    hasPreview: false,
    favourite: false,
    connected: true,
    ...p,
  });
  const cards = [
    card({ name: "Heart" }),
    card({ name: "Kore", provider: "google_chirp", isPaid: true, category: "Announcer", accent: "British" }),
    card({ name: "Anushka", provider: "sarvam", isPaid: true, language: "ta", category: "Tamil", accent: "Indian", connected: false }),
    card({ name: "Me", provider: "chatterbox", isClone: true, category: "Storytelling" }),
  ];
  const names = (f = NO_FILTER) => filterVoices(cards, f).map((c) => c.name);

  it("hides paid voices without a key, and splits Free / Paid / My voices", () => {
    expect(names()).toEqual(["Heart", "Kore", "Me"]);
    expect(names({ ...NO_FILTER, tab: "free" })).toEqual(["Heart", "Me"]);
    expect(names({ ...NO_FILTER, tab: "paid" })).toEqual(["Kore"]);
    expect(names({ ...NO_FILTER, tab: "mine" })).toEqual(["Me"]);
  });

  it("search, accent and category narrow the list", () => {
    expect(names({ ...NO_FILTER, q: "google" })).toEqual(["Kore"]);
    expect(names({ ...NO_FILTER, accent: "British" })).toEqual(["Kore"]);
    expect(names({ ...NO_FILTER, category: "Storytelling" })).toEqual(["Me"]);
    expect(names({ ...NO_FILTER, language: "ta" })).toEqual([]);
    expect(accentsOf(cards)).toEqual(["American", "British"]);
  });

  it("lists the paid services that still need a key", () => {
    expect(unconnectedPaid({ kokoro: true, chatterbox: true, elevenlabs: false, google_chirp: true, sarvam: false })).toEqual(["elevenlabs", "sarvam"]);
  });
});

describe("preview", () => {
  it("plays the kept preview without making it again", async () => {
    db.rows("voices")[0]!.preview_path = "tools/voice/voice_preview/p.mp3";
    db.rows("media_files").push({ id: "f1", path: "tools/voice/voice_preview/p.mp3", deleted_at: null, expires_at: null });
    const r = await lib.previewVoice(OWNER, KOKORO, false);
    expect(r).toMatchObject({ ok: true, url: expect.stringContaining("p.mp3") });
    expect(started).toHaveLength(0);
  });

  it("makes a free preview once with the fixed sentence", async () => {
    const r = await lib.previewVoice(OWNER, KOKORO, false);
    expect(r).toEqual({ ok: true, jobId: "job-1" });
    expect(started[0]).toMatchObject({ type: "voice.preview", spend: null, compute: "gpu", input: { voice_row_id: KOKORO, provider: "kokoro", language: "en-US" } });
  });

  it("a paid voice without its key is Not connected; with it the small cost is reserved", async () => {
    expect(await lib.previewVoice(OWNER, SARVAM, false)).toMatchObject({ ok: false, reason: "not_connected" });
    saved.sarvam_api_key = "k-not-real";
    const r = await lib.previewVoice(OWNER, SARVAM, false);
    expect(r.ok).toBe(true);
    expect(started[0]).toMatchObject({ compute: "cpu", keys: ["sarvam_api_key"], spend: { meter: "paid", provider: "sarvam", action: "voice.preview" } });
    spentInr = 10;
    expect(await lib.previewVoice(OWNER, SARVAM, false)).toMatchObject({ ok: false, reason: "cap_reached" });
  });

  it("the finished preview is kept on the voice (first one wins)", async () => {
    const job = { id: "j", type: "voice.preview", project_id: null, input: { voice_row_id: KOKORO } } as never;
    await onPreviewComplete(job, { voice_row_id: KOKORO, preview_path: "tools/voice/voice_preview/a.mp3" });
    await onPreviewComplete(job, { voice_row_id: KOKORO, preview_path: "tools/voice/voice_preview/b.mp3" });
    await onPreviewComplete(job, { voice_row_id: SARVAM, preview_path: "projects/x/voice_preview/c.mp3" });
    expect(db.rows("voices")[0]!.preview_path).toBe("tools/voice/voice_preview/a.mp3");
    expect(db.rows("voices")[1]!.preview_path).toBeNull();
  });
});

describe("Refresh list (ElevenLabs)", () => {
  it("needs the key", async () => {
    expect(await lib.refreshRemoteVoices(OWNER)).toMatchObject({ ok: false, reason: "not_connected" });
    saved.elevenlabs_api_key = "k-not-real";
    expect(await lib.refreshRemoteVoices(OWNER)).toEqual({ ok: true, jobId: "job-1" });
    expect(started[0]).toMatchObject({ type: "voice.list_remote", input: { provider: "elevenlabs" } });
  });

  it("adds the account's voices and hides ones no longer on it", async () => {
    db.rows("voices").push(row("aaaaaaaa-0000-4000-8000-000000000009", "elevenlabs", { provider_voice_id: "old" }));
    await lib.onListRemoteComplete({} as never, {
      provider: "elevenlabs",
      voices: [
        { voice_id: "abc123", name: "Rachel", style: "calm", accent: "American", category: "Storytelling" },
        { voice_id: "bad id; drop", name: "x" },
        { voice_id: "def456", name: "Adam", category: "Nonsense" },
      ],
    });
    const eleven = db.rows("voices").filter((v) => v.provider === "elevenlabs");
    expect(eleven.find((v) => v.provider_voice_id === "old")!.enabled).toBe(false);
    expect(eleven.find((v) => v.provider_voice_id === "abc123")).toMatchObject({ name: "Rachel", is_paid: true, category: "Storytelling", enabled: true });
    expect(eleven.find((v) => v.provider_voice_id === "def456")!.category).toBe("Conversational");
    expect(eleven).toHaveLength(3);
  });
});

describe("Settings → Test for voice keys", () => {
  it("needs the saved key; ElevenLabs only lists voices (no money)", async () => {
    expect(await lib.startKeyTest(OWNER, "elevenlabs")).toMatchObject({ ok: false, reason: "not_connected" });
    saved.elevenlabs_api_key = "k-not-real";
    expect(await lib.startKeyTest(OWNER, "elevenlabs")).toEqual({ ok: true, jobId: "job-1" });
    expect(started[0]).toMatchObject({ type: "voice.key_test", keys: ["elevenlabs_api_key"], compute: "cpu", spend: null, input: { provider: "elevenlabs" } });
  });

  it("Sarvam makes one word: under ₹1, reserved against the cap", async () => {
    saved.sarvam_api_key = "k-not-real";
    await lib.startKeyTest(OWNER, "sarvam");
    const spend = started[0]!.spend as { amountInr: number; provider: string };
    expect(spend.provider).toBe("sarvam");
    expect(spend.amountInr).toBeLessThan(1);
    expect((started[0]!.input as Record<string, unknown>).char_budget).toBe(10);
    spentInr = 10;
    expect(await lib.startKeyTest(OWNER, "sarvam")).toMatchObject({ ok: false, reason: "cap_reached" });
  });
});
