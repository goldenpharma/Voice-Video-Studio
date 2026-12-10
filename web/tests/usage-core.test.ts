import { describe, expect, it } from "vitest";
import {
  activity,
  activityCsv,
  claudeCard,
  claudeGroup,
  filesCard,
  GB,
  googleChars,
  istDay,
  istMonthRange,
  modalCard,
  modalOverflowDue,
  monthEndPace,
  monthOptions,
  paidCard,
  paidGroup,
  perVideo,
  staleReservations,
  youtubeToday,
  type LedgerRow,
} from "@/lib/usage-core";

// Phase 17 task 2: the Usage page numbers on a seeded ledger.

const S = {
  budget_cap_inr: 1000,
  budget_warn_percent: 80,
  usd_inr_rate: 95,
  claude_cap_usd: 100,
  modal_free_credit_usd: 30,
  egress_warn_gb: 50,
  egress_stop_warn_gb: 150,
  supabase_egress_quota_gb: 250,
};
const NOW = new Date("2026-12-16T06:30:00Z"); // 16/12/2026 12:00 PM IST
const P1 = "p1";
const P2 = "p2";
let n = 0;
function row(p: Partial<LedgerRow>): LedgerRow {
  return {
    id: `l${++n}`,
    meter: "paid",
    provider: "runpod",
    action: "runpod.video",
    project_id: null,
    job_id: null,
    units: null,
    unit_label: null,
    amount_usd: null,
    amount_inr: 0,
    status: "final",
    note: null,
    created_by: "m1",
    created_at: "2026-12-10T10:00:00Z",
    ...p,
  };
}

const LEDGER: LedgerRow[] = [
  row({ action: "runpod.video", amount_inr: 232, project_id: P1, units: 5, unit_label: "seconds" }),
  row({ action: "runpod.image", amount_inr: 48, project_id: P1 }),
  row({ provider: "sarvam", action: "voice.generate", amount_inr: 32, project_id: P2, units: 21_000, unit_label: "characters" }),
  row({ provider: "google_chirp", action: "voice.generate", amount_inr: 0, units: 120_000, unit_label: "characters", project_id: P2 }),
  row({ provider: "elevenlabs", action: "elevenlabs.music", amount_inr: 40, status: "released", project_id: P2 }),
  row({ provider: "elevenlabs", action: "voice.generate", amount_inr: 10, status: "reserved", created_by: "m2" }),
  row({ meter: "claude", provider: "anthropic", action: "scene_plan", amount_inr: 190, amount_usd: 2, project_id: P1 }),
  row({ meter: "claude", provider: "anthropic", action: "llm.fact_list", amount_inr: 114, amount_usd: 1.2, project_id: P1 }),
  row({ meter: "modal", provider: "modal", action: "render.full", amount_inr: 570, amount_usd: 6, units: 1800, unit_label: "seconds", job_id: "j-gpu", project_id: P1 }),
  row({ meter: "modal", provider: "modal", action: "align.run", amount_inr: 9.5, amount_usd: 0.1, units: 600, unit_label: "seconds", job_id: "j-cpu", project_id: P2 }),
];

describe("months in IST", () => {
  it("covers the IST calendar month", () => {
    const r = istMonthRange("2026-12", NOW);
    expect(r.label).toBe("December 2026");
    expect(r.start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-31T18:30:00.000Z");
    expect(istMonthRange("bad", NOW).key).toBe("2026-12");
    expect(istMonthRange(null, new Date("2026-11-30T19:00:00Z")).key).toBe("2026-12");
  });
  it("lists this month first", () => {
    const m = monthOptions(NOW, 3);
    expect(m.map((x) => x.label)).toEqual(["December 2026", "November 2026", "October 2026"]);
  });
  it("names the IST day", () => {
    expect(istDay(new Date("2026-12-09T19:00:00Z"))).toBe("2026-12-10");
  });
});

describe("paid services meter", () => {
  it("adds reserved and final rows, not released ones, and splits by service", () => {
    const c = paidCard(LEDGER, S, istMonthRange("2026-12", NOW), NOW);
    expect(c.spentInr).toBe(322);
    expect(c.level).toBe("ok");
    const split = Object.fromEntries(c.split.map((s) => [s.key, s.amount]));
    expect(split).toEqual({ clips: 232, pictures: 48, sarvam: 32, google: 0, elevenlabs: 10, music: 0, worker: 0 });
  });
  it("warns at 80% and stops at 100%", () => {
    const r = istMonthRange("2026-12", NOW);
    expect(paidCard([row({ amount_inr: 800 })], S, r, NOW).level).toBe("warn");
    expect(paidCard([row({ amount_inr: 1000 })], S, r, NOW).level).toBe("stopped");
  });
  it("projects the month end from the days gone", () => {
    const r = istMonthRange("2026-12", NOW);
    // 15.5 days gone of 31 → double.
    expect(monthEndPace(312, r, NOW)).toBeCloseTo(624, 0);
    expect(monthEndPace(312, istMonthRange("2026-11", NOW), NOW)).toBe(312);
  });
  it("groups providers in plain words", () => {
    expect(paidGroup({ provider: "runpod", action: "runpod.image" })).toBe("pictures");
    expect(paidGroup({ provider: "runpod", action: "runpod.video" })).toBe("clips");
    expect(paidGroup({ provider: "modal", action: "modal.overflow" })).toBe("worker");
    expect(paidGroup({ provider: "elevenlabs", action: "elevenlabs.music" })).toBe("music");
  });
});

describe("Claude, Modal, Google, YouTube and files", () => {
  it("shows the Claude credit in dollars with its own split", () => {
    const c = claudeCard(LEDGER, S);
    expect(c.spentUsd).toBe(3.2);
    expect(c.spentInr).toBe(304);
    expect(c.capUsd).toBe(100);
    expect(Object.fromEntries(c.split.map((s) => [s.key, s.amount]))).toEqual({ research: 0, facts: 1.2, scenes: 2, suggestions: 0 });
    expect(claudeGroup("llm.angles")).toBe("research");
    expect(claudeGroup("llm.description_bits")).toBe("suggestions");
  });
  it("estimates Modal use with CPU and GPU minutes", () => {
    const c = modalCard(LEDGER, S, (id) => (id === "j-gpu" ? "gpu" : id === "j-cpu" ? "cpu" : null));
    expect(c).toMatchObject({ usedUsd: 6.1, freeUsd: 30, overUsd: 0, gpuMinutes: 30, cpuMinutes: 10, level: "ok" });
    const over = modalCard([row({ meter: "modal", provider: "modal", amount_usd: 31.5, amount_inr: 0 })], S, () => null);
    expect(over).toMatchObject({ overUsd: 1.5, level: "warn" });
  });
  it("counts Google characters from the ledger units", () => {
    expect(googleChars(LEDGER, 1_000_000)).toEqual({ used: 120_000, free: 1_000_000 });
  });
  it("reads today's YouTube units (Pacific day)", () => {
    expect(youtubeToday({ day: "2026-12-15", used: 1700 }, NOW)).toEqual({ used: 1700, daily: 10_000 });
    expect(youtubeToday({ day: "2026-12-14", used: 1700 }, NOW).used).toBe(0);
  });
  it("warns about data out at 50 GB and 150 GB", () => {
    expect(filesCard(1.2 * GB, 14 * GB, S)).toMatchObject({ sentGb: 14, quotaGb: 250, level: "ok", tip: null });
    expect(filesCard(0, 60 * GB, S).level).toBe("warn");
    expect(filesCard(0, 151 * GB, S)).toMatchObject({ level: "stop", tip: expect.stringContaining("Download finished videos once") });
  });
});

describe("per video and activity", () => {
  it("totals each video and the average", () => {
    const v = perVideo(LEDGER, new Map([[P1, "Dead Phone Carriers"]]));
    const p1 = v.rows.find((r) => r.projectId === P1)!;
    expect(p1).toMatchObject({ title: "Dead Phone Carriers", paidInr: 280, claudeInr: 304, modalMinutes: 30 });
    const p2 = v.rows.find((r) => r.projectId === P2)!;
    expect(p2).toMatchObject({ title: "A deleted video", paidInr: 32, claudeInr: 0, modalMinutes: 10 });
    expect(v.averageInr).toBe(308);
  });
  it("lists every paid action in plain words, newest first, with filters", () => {
    const names = { member: new Map([["m1", "Sidfiy"]]), project: new Map([[P1, "Dead Phone Carriers"]]) };
    const all = activity(LEDGER, names);
    expect(all).toHaveLength(8); // Modal free-credit rows are not listed
    const clip = all.find((r) => r.what.startsWith("AI clip"))!;
    expect(clip).toMatchObject({ what: "AI clip for 'Dead Phone Carriers'", service: "RunPod", units: "5 s", amountInr: 232, status: "Final", who: "Sidfiy" });
    expect(all.find((r) => r.memberId === "m2")!.who).toBe("A former member");
    expect(activity(LEDGER, names, { meter: "claude" })).toHaveLength(2);
    expect(activity(LEDGER, names, { service: "sarvam" })[0]!.units).toBe("21,000 characters");
    expect(activity(LEDGER, names, { project: P2 })).toHaveLength(3);
    expect(activity(LEDGER, names, { person: "m2" })).toHaveLength(1);
    for (const r of all) expect(r.what).not.toMatch(/\.|_/);
  });
  it("makes a safe CSV", () => {
    const rows = activity([row({ amount_inr: 12.5, created_at: "2026-12-10T18:45:00Z" })], { member: new Map([["m1", "=cmd"]]), project: new Map() });
    const csv = activityCsv(rows, { date: () => "11/12/2026", time: () => "12:15 AM" });
    expect(csv.split("\r\n")[0]).toBe('"Date","Time (IST)","Who","What","Service","Units","Amount (INR)","Amount (USD)","Status"');
    expect(csv).toContain(`"'=cmd"`);
    expect(csv).toContain('"12.5"');
  });
});

describe("hourly upkeep rules", () => {
  it("writes only the new Modal overflow", () => {
    expect(modalOverflowDue(29, 30, 0, 95)).toBeNull();
    expect(modalOverflowDue(32, 30, 0, 95)).toEqual({ usd: 2, inr: 190 });
    expect(modalOverflowDue(32, 30, 2, 95)).toBeNull();
    expect(modalOverflowDue(33, 30, 2, 95)).toEqual({ usd: 1, inr: 95 });
  });
  it("gives back reservations older than 2 hours whose job is finished, silent or missing", () => {
    const old = new Date(NOW.getTime() - 3 * 3600_000).toISOString();
    const fresh = new Date(NOW.getTime() - 30 * 60_000).toISOString();
    const reserved = [
      { id: "a", status: "reserved" as const, created_at: old }, // job done
      { id: "b", status: "reserved" as const, created_at: old }, // job running, heard just now
      { id: "c", status: "reserved" as const, created_at: old }, // job silent
      { id: "d", status: "reserved" as const, created_at: old }, // no job
      { id: "e", status: "reserved" as const, created_at: fresh }, // too new
    ];
    const jobs = [
      { id: "ja", status: "done", ledger_id: "a", last_heard_at: old, started_at: old, created_at: old },
      { id: "jb", status: "running", ledger_id: "b", last_heard_at: new Date(NOW.getTime() - 60_000).toISOString(), started_at: old, created_at: old },
      { id: "jc", status: "running", ledger_id: "c", last_heard_at: new Date(NOW.getTime() - 20 * 60_000).toISOString(), started_at: old, created_at: old },
    ];
    expect(staleReservations(reserved, jobs, NOW)).toEqual(["a", "c", "d"]);
  });
});
