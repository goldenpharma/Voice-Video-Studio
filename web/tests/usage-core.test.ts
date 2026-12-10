import { describe, expect, it } from "vitest";
import {
  activityCsv,
  actionWords,
  claudeKind,
  claudeMeterUsage,
  egress,
  googleChars,
  istMonthKey,
  modalMeterUsage,
  modalOverflowDue,
  monthEndPace,
  monthLabel,
  monthRange,
  paidKind,
  paidMeter,
  perVideo,
  recentMonths,
  staleReservations,
  toActivity,
  unitsText,
  type LedgerRow,
  type UsageSettings,
} from "@/lib/usage-core";

const S: UsageSettings = { budget_cap_inr: 1000, budget_warn_percent: 80, usd_inr_rate: 95, claude_cap_usd: 100, modal_free_credit_usd: 30, egress_warn_gb: 50, egress_stop_warn_gb: 150, supabase_egress_quota_gb: 250 };
const NOW = new Date("2026-12-16T06:30:00Z"); // 16/12/2026 12:00 PM IST, 15.5 days into December

let n = 0;
function row(p: Partial<LedgerRow>): LedgerRow {
  n++;
  return { id: `l${n}`, meter: "paid", provider: "runpod", action: "runpod.video", project_id: "p1", units: null, unit_label: null, amount_usd: null, amount_inr: 0, status: "final", created_by: "m1", created_at: "2026-12-05T10:00:00Z", ...p };
}

/** A month of spending: ₹232 AI clips, ₹48 pictures, ₹32 Sarvam, a ₹100 released clip; Claude $3.20; Modal 6.10. */
const LEDGER: LedgerRow[] = [
  row({ action: "runpod.video", amount_inr: 116, amount_usd: 1.22, units: 5, unit_label: "second" }),
  row({ action: "runpod.video", amount_inr: 116, amount_usd: 1.22, units: 5, unit_label: "second", status: "reserved" }),
  row({ action: "runpod.video", amount_inr: 100, status: "released" }),
  row({ action: "runpod.image", amount_inr: 48, units: 10, unit_label: "picture" }),
  row({ provider: "sarvam", action: "voice.generate", amount_inr: 32, units: 21_333, unit_label: "characters", project_id: "p2" }),
  row({ provider: "google_chirp", action: "voice.generate", amount_inr: 0, units: 120_000, unit_label: "characters", project_id: "p2" }),
  row({ meter: "claude", provider: "anthropic", action: "scene_plan", amount_inr: 190, amount_usd: 2, project_id: "p1" }),
  row({ meter: "claude", provider: "anthropic", action: "llm.fact_check", amount_inr: 76, amount_usd: 0.8 }),
  row({ meter: "claude", provider: "anthropic", action: "llm.angles", amount_inr: 38, amount_usd: 0.4, project_id: null }),
  row({ meter: "modal", provider: "modal", action: "render.full", amount_inr: 380, amount_usd: 4, units: 1200, unit_label: "seconds" }),
  row({ meter: "modal", provider: "modal", action: "voice.generate", amount_inr: 199.5, amount_usd: 2.1, units: 600, unit_label: "seconds", project_id: "p2" }),
];

describe("months", () => {
  it("uses the IST calendar month", () => {
    expect(istMonthKey(new Date("2026-11-30T18:29:00Z"))).toBe("2026-11");
    expect(istMonthKey(new Date("2026-11-30T18:30:00Z"))).toBe("2026-12");
    expect(monthRange("2026-12").start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(monthRange("2026-12").end.toISOString()).toBe("2026-12-31T18:30:00.000Z");
    expect(monthLabel("2026-12")).toBe("December 2026");
    expect(recentMonths(NOW, 3)).toEqual(["2026-12", "2026-11", "2026-10"]);
  });
  it("projects the month end linearly from the days elapsed", () => {
    expect(monthEndPace(312, "2026-12", NOW)).toBeCloseTo((312 / 15.5) * 31, 1);
    expect(monthEndPace(312, "2026-11", NOW)).toBe(312);
    expect(monthEndPace(50, "2026-12", new Date("2026-12-01T00:00:00Z"))).toBe(50); // under a day in: no projection
  });
});

describe("meters from a seeded ledger", () => {
  it("paid services: reserved + final count, released does not; split by service", () => {
    const m = paidMeter(LEDGER, S, "2026-12", NOW);
    expect(m.spentInr).toBe(312);
    expect(m.level).toBe("ok");
    expect(Object.fromEntries(m.split.map((x) => [x.label, x.inr]))).toEqual({ "AI clips": 232, "AI pictures": 48, Sarvam: 32, "Google voice": 0, ElevenLabs: 0, Music: 0 });
    expect(m.paceInr).toBeGreaterThan(600);
  });
  it("paid services: amber from 80%, red (stopped) at 100%", () => {
    expect(paidMeter([row({ amount_inr: 800 })], S, "2026-12", NOW).level).toBe("warn");
    expect(paidMeter([row({ amount_inr: 1000 })], S, "2026-12", NOW).level).toBe("stopped");
  });
  it("Claude credit in dollars with its own cap, split by kind", () => {
    const c = claudeMeterUsage(LEDGER, S);
    expect(c.spentUsd).toBe(3.2);
    expect(c.spentInr).toBe(304);
    expect(c.level).toBe("ok");
    expect(Object.fromEntries(c.split.map((x) => [x.label, x.usd]))).toEqual({ Research: 0.4, "Fact check": 0.8, "Scene plans": 2, Suggestions: 0 });
  });
  it("Modal: dollars of the free credit, CPU and GPU minutes, amber past the free credit", () => {
    const m = modalMeterUsage(LEDGER, S);
    expect(m.usedUsd).toBe(6.1);
    expect(m.cpuMinutes).toBe(20);
    expect(m.gpuMinutes).toBe(10);
    expect(m.level).toBe("ok");
    const over = modalMeterUsage([...LEDGER, row({ meter: "modal", provider: "modal", action: "render.full", amount_usd: 25, amount_inr: 2375 })], S);
    expect(over.overUsd).toBe(1.1);
    expect(over.level).toBe("warn");
  });
  it("Google free characters come from the ledger units", () => {
    expect(googleChars(LEDGER, 1_000_000)).toEqual({ used: 120_000, free: 1_000_000 });
  });
  it("data sent out: amber at 50 GB, red at 150 GB (decimal GB, as Supabase bills)", () => {
    const GB = 1e9;
    expect(egress(14 * GB, S).level).toBe("ok");
    expect(egress(49.9 * GB, S).level).toBe("ok");
    expect(egress(48 * 1024 ** 3, S).level).toBe("warn"); // 48 GiB is 51.5 GB
    expect(egress(50 * GB, S).level).toBe("warn");
    expect(egress(151 * GB, S).level).toBe("high");
  });
  it("per-video totals and the average", () => {
    const v = perVideo(LEDGER, new Map([["p1", "Dead Phone Carriers"], ["p2", "Pager networks"]]));
    expect(v.rows[0]).toMatchObject({ title: "Dead Phone Carriers", paidInr: 280, claudeInr: 266, modalMinutes: 20 });
    expect(v.rows[1]).toMatchObject({ title: "Pager networks", paidInr: 32, claudeInr: 0, modalMinutes: 10 });
    expect(v.averagePaidInr).toBe(156);
  });
});

describe("categories and words", () => {
  it("maps providers and actions", () => {
    expect(paidKind({ provider: "elevenlabs", action: "elevenlabs.music" })).toBe("music");
    expect(paidKind({ provider: "elevenlabs", action: "voice.generate" })).toBe("elevenlabs");
    expect(paidKind({ provider: "modal", action: "modal.overflow" })).toBe("modal_overflow");
    expect(claudeKind("llm.shorts_pick")).toBe("suggestions");
    expect(claudeKind("llm.script_part")).toBe("research");
    expect(actionWords("runpod.video")).toBe("AI clip");
    expect(actionWords("voice.generate")).toBe("Voiceover");
    expect(unitsText(8412, "characters")).toBe("8,412 characters");
    expect(unitsText(5, "second")).toBe("5 s");
    expect(unitsText(null, null)).toBe("—");
  });
  it("activity rows read in plain words and export to CSV safely", () => {
    const names = { members: new Map([["m1", "Sidfiy"]]), projects: new Map([["p1", "Dead Phone Carriers"]]) };
    const a = toActivity(LEDGER[0]!, names);
    expect(a).toMatchObject({ who: "Sidfiy", what: "AI clip for “Dead Phone Carriers”", serviceLabel: "RunPod", units: "5 s", inr: 116, status: "Final" });
    const evil = toActivity(row({ project_id: "p9" }), { members: new Map([["m1", "=HYPERLINK(\"x\")"]]), projects: new Map([["p9", "A, \"quoted\" title"]]) });
    const csv = activityCsv([a, evil], { date: () => "05/12/2026", time: () => "3:30 PM IST" });
    expect(csv.split("\r\n")[0]).toBe("Date,Time (IST),Who,What,Meter,Service,Units,Amount (INR),Amount (USD),Status");
    expect(csv).toContain("05/12/2026,3:30 PM IST,Sidfiy,AI clip for “Dead Phone Carriers”,Paid services,RunPod,5 s,116.00,1.2200,Final");
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"AI clip for “A, ""quoted"" title”"`);
  });
});

describe("cleanup helpers", () => {
  const old = "2026-12-16T03:00:00Z"; // 3.5 h before NOW
  it("old reservations: no job or a failed job → released; a finished job → kept as spent; a silent job → timed out first", () => {
    const rows = [
      { id: "done", status: "reserved" as const, created_at: old },
      { id: "quiet", status: "reserved" as const, created_at: old },
      { id: "talking", status: "reserved" as const, created_at: old },
      { id: "orphan", status: "reserved" as const, created_at: old },
      { id: "failed", status: "reserved" as const, created_at: old },
      { id: "young", status: "reserved" as const, created_at: "2026-12-16T06:00:00Z" },
      { id: "final", status: "final" as const, created_at: old },
    ];
    const jobs = [
      { id: "j-done", ledger_id: "done", status: "done", last_heard_at: old, started_at: old, created_at: old },
      { id: "j-quiet", ledger_id: "quiet", status: "running", last_heard_at: "2026-12-16T04:00:00Z", started_at: old, created_at: old },
      { id: "j-talking", ledger_id: "talking", status: "running", last_heard_at: "2026-12-16T06:29:00Z", started_at: old, created_at: old },
      { id: "j-failed", ledger_id: "failed", status: "failed", last_heard_at: old, started_at: old, created_at: old },
    ];
    const s = staleReservations(rows, jobs, NOW);
    expect(s.release.sort()).toEqual(["failed", "orphan"]);
    // A done job's money is never handed back (its settle may have failed once).
    expect(s.settle).toEqual(["done"]);
    // A running-but-silent job is not released here: it is timed out (marked failed) first.
    expect(s.timeOutJobs).toEqual(["j-quiet"]);
  });
  it("Modal overflow: only what is over the free credit and not charged yet", () => {
    expect(modalOverflowDue(29, 30, 0, 95)).toBeNull();
    expect(modalOverflowDue(32.5, 30, 0, 95)).toEqual({ usd: 2.5, inr: 237.5 });
    expect(modalOverflowDue(32.5, 30, 2, 95)).toEqual({ usd: 0.5, inr: 47.5 });
    expect(modalOverflowDue(32.5, 30, 2.5, 95)).toBeNull();
  });
});
