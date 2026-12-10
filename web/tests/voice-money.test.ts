import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { applyPronunciations, budgetLine, capReachedText, costLabel, inrPerChar, planVoiceCost, type VoicePrices } from "@/lib/voice-core";

let db: FakeDb;
let spentInr = 0;
const CAP = 10;

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({
  getSettings: vi.fn(async () => ({ budget_cap_inr: CAP, budget_warn_percent: 80, usd_inr_rate: 95, confirm_cost_over_inr: 5, claude_cap_usd: 100, working_files_keep_hours: 24 })),
}));

const { voiceMoney, googleFreeCharsLeft, loadVoicePrices, istMonthStart } = await import("@/lib/voice-money");
const { reserveSpend } = await import("@/lib/budget");

const PRICES: VoicePrices = {
  "elevenlabs.tts": { inrPerChar: 0, freeChars: 0 },
  "google.chirp3": { inrPerChar: 0.00285, freeChars: 1_000_000 },
  "sarvam.tts": { inrPerChar: 0.0015, freeChars: 0 },
};

beforeEach(() => {
  db = new FakeDb();
  spentInr = 0;
  db.rows("price_table").push(
    { key: "elevenlabs.tts", price_inr: 0, price_usd: null, free_units_per_month: 0 },
    { key: "google.chirp3", price_inr: null, price_usd: 0.00003, free_units_per_month: 1000000 },
    { key: "sarvam.tts", price_inr: 0.0015, price_usd: null, free_units_per_month: 0 },
  );
  db.rpcHandlers.month_spend = () => spentInr;
  // Stand-in for studio.reserve_spend: refuses anything that would cross the ₹10 cap.
  db.rpcHandlers.reserve_spend = (a) => {
    const amount = Number(a.p_amount_inr);
    if (a.p_meter === "paid" && spentInr + amount > CAP) throw new Error("cap_reached");
    spentInr += amount;
    const id = crypto.randomUUID();
    db.rows("cost_ledger").push({ id, meter: a.p_meter, provider: a.p_provider, amount_inr: amount, status: "reserved", units: null, created_at: new Date().toISOString() });
    return id;
  };
});

describe("voice cost (pure)", () => {
  it("free voices cost nothing and reserve nothing", () => {
    const p = planVoiceCost({ provider: "kokoro", chars: 8412, prices: PRICES, confirmOverInr: 50 });
    expect(p).toMatchObject({ paid: false, estimateInr: 0, reserveInr: 0, charBudget: null, needsConfirm: false });
    expect(costLabel(p)).toBe("Free");
  });

  it("Sarvam: ₹15 per 10,000 characters, with room for one automatic redo", () => {
    const p = planVoiceCost({ provider: "sarvam", chars: 4000, prices: PRICES, confirmOverInr: 50 });
    expect(p.estimateInr).toBe(6);
    expect(p.charBudget).toBe(4800);
    expect(p.reserveInr).toBe(7.2);
    expect(p.pricing).toEqual({ inr_per_char: 0.0015, free_chars: 0 });
    expect(costLabel(p)).toBe("About ₹6");
  });

  it("Google: free characters first, then $30 per 10,00,000", () => {
    expect(planVoiceCost({ provider: "google_chirp", chars: 5000, prices: PRICES, freeCharsLeft: 1_000_000, confirmOverInr: 50 }).estimateInr).toBe(0);
    const p = planVoiceCost({ provider: "google_chirp", chars: 5000, prices: PRICES, freeCharsLeft: 1000, confirmOverInr: 50 });
    expect(p.estimateInr).toBe(11.4); // 4,000 × ₹0.00285
    expect(p.pricing.free_chars).toBe(1000);
  });

  it("ElevenLabs is ₹0 on the owner's plan but still a paid action (characters counted)", () => {
    const p = planVoiceCost({ provider: "elevenlabs", chars: 9000, prices: PRICES, confirmOverInr: 50 });
    expect(p).toMatchObject({ paid: true, estimateInr: 0, charBudget: 10800 });
  });

  it("asks to confirm at ₹50 or more", () => {
    expect(planVoiceCost({ provider: "sarvam", chars: 33_334, prices: PRICES, confirmOverInr: 50 }).needsConfirm).toBe(true);
    expect(planVoiceCost({ provider: "sarvam", chars: 33_000, prices: PRICES, confirmOverInr: 50 }).needsConfirm).toBe(false);
  });

  it("price per character: ₹ wins, else $ × rate", () => {
    expect(inrPerChar({ price_inr: "0.0015", price_usd: null }, 95)).toBe(0.0015);
    expect(inrPerChar({ price_inr: null, price_usd: 0.00003 }, 95)).toBeCloseTo(0.00285);
    expect(inrPerChar(undefined, 95)).toBe(0);
  });

  it("budget lines: red at the cap, amber at 80%", () => {
    expect(budgetLine("stopped", 100, 1000)).toEqual({
      tone: "red",
      text: "This month's ₹1,000 limit is reached. Paid voices, AI pictures, AI clips and AI music are stopped. Free tools still work. The owner can raise the limit in Settings.",
    });
    expect(budgetLine("warn", 84.6, 1000)?.tone).toBe("amber");
    expect(budgetLine("warn", 84.6, 1000)?.text).toContain("84%");
    expect(budgetLine("ok", 10, 1000)).toBeNull();
    expect(capReachedText(125000)).toContain("₹1,25,000");
  });

  it("fixes pronunciations as whole words, any case, longest first", () => {
    const list = [
      { written: "iDEN", spoken: "eye den" },
      { written: "Amp'd", spoken: "amped" },
      { written: "RAZR", spoken: "razor" },
      { written: "RAZR V3", spoken: "razor vee three" },
    ];
    expect(applyPronunciations("The iden and RAZR V3, then the razr. Amp'd Mobile. IDENTITY stays.", list)).toBe(
      "The eye den and razor vee three, then the razor. amped Mobile. IDENTITY stays.",
    );
  });
});

describe("voice money with the cap at ₹10", () => {
  it("loads prices from the price table", async () => {
    const p = await loadVoicePrices();
    expect(p["sarvam.tts"]!.inrPerChar).toBe(0.0015);
    expect(p["google.chirp3"]!.inrPerChar).toBeCloseTo(0.00285);
    expect(p["google.chirp3"]!.freeChars).toBe(1_000_000);
  });

  it("a paid voice under the cap reserves its amount; the next one that would cross the cap is stopped", async () => {
    const first = await voiceMoney("sarvam", 4000, "voice.generate");
    expect(first.blocked).toBe(false);
    expect(first.plan.estimateInr).toBe(6);
    expect(first.spend).toEqual({ meter: "paid", provider: "sarvam", action: "voice.generate", amountInr: 7.2 });
    expect((await reserveSpend({ ...first.spend! })).ok).toBe(true);

    const second = await voiceMoney("sarvam", 4000, "voice.generate");
    // ₹7.20 of ₹10 used: 72% — no warning yet, but the reservation would cross the cap.
    expect(second.line).toBeNull();
    const r = await reserveSpend({ ...second.spend! });
    expect(r).toMatchObject({ ok: false, reason: "cap_reached" });
  });

  it("warns at 80% and blocks paid voices at the cap; free voices still work", async () => {
    spentInr = 8.5;
    const warn = await voiceMoney("sarvam", 100, "voice.generate");
    expect(warn.line?.tone).toBe("amber");
    expect(warn.blocked).toBe(false);
    spentInr = 10;
    const stop = await voiceMoney("sarvam", 100, "voice.generate");
    expect(stop.blocked).toBe(true);
    expect(stop.line).toEqual({ tone: "red", text: expect.stringContaining("This month's ₹10 limit is reached. Paid voices") });
    const free = await voiceMoney("kokoro", 100, "voice.generate");
    expect(free).toMatchObject({ blocked: false, line: null, spend: null });
  });

  it("asks to confirm at the owner's confirm level", async () => {
    expect((await voiceMoney("sarvam", 4000, "voice.generate")).plan.needsConfirm).toBe(true); // ₹6 ≥ ₹5 in this test
  });

  it("counts this month's Google characters from the ledger", async () => {
    const now = new Date("2026-12-09T10:00:00Z");
    db.rows("cost_ledger").push(
      { meter: "paid", provider: "google_chirp", status: "final", units: 600_000, created_at: "2026-12-02T00:00:00Z" },
      { meter: "paid", provider: "google_chirp", status: "released", units: 900_000, created_at: "2026-12-02T00:00:00Z" },
      { meter: "paid", provider: "google_chirp", status: "final", units: 900_000, created_at: "2026-11-20T00:00:00Z" },
    );
    expect(await googleFreeCharsLeft(PRICES, now)).toBe(400_000);
    expect(istMonthStart(now).toISOString()).toBe("2026-11-30T18:30:00.000Z");
  });
});
