import { describe, expect, it } from "vitest";
import {
  clashInfo,
  clock12,
  defaultPublishAt,
  findClash,
  fromIst,
  goesLiveIn,
  istLine,
  nextBlock,
  nextFreeSlot,
  parseDdMmYyyy,
  studioDate,
  timeProblem,
  toIst,
  tooClose,
  utcLine,
  type Busy,
} from "@/lib/schedule/slots";

// Rule 11: default 12:00 AM IST; never two videos on one channel within 6 hours; next free slot in 6-hour blocks.

const ist = (day: number, h: number, m = 0, month = 12) => fromIst({ year: 2026, month, day, hour24: h, minute: m })!;
const NOW = ist(10, 9, 0); // 10/12/2026 9:00 AM IST

describe("IST and UTC", () => {
  it("12:00 AM IST is 6:30 PM UTC the day before", () => {
    const at = ist(12, 0);
    expect(at.toISOString()).toBe("2026-12-11T18:30:00.000Z");
    expect(utcLine(at)).toBe("That is 6:30 PM UTC the day before");
    expect(istLine(at)).toBe("12/12/2026 at 12:00 AM IST");
    expect(studioDate(at)).toBe("Dec 12, 2026");
    expect(clock12(at)).toBe("12:00 AM");
  });

  it("handles the same day, month ends and year ends across midnight", () => {
    expect(utcLine(ist(12, 9, 0))).toBe("That is 3:30 AM UTC the same day");
    expect(fromIst({ year: 2027, month: 1, day: 1, hour24: 0, minute: 0 })!.toISOString()).toBe("2026-12-31T18:30:00.000Z");
    expect(toIst(new Date("2026-12-31T18:30:00Z"))).toEqual({ year: 2027, month: 1, day: 1, hour24: 0, minute: 0 });
    expect(studioDate(new Date("2026-12-31T18:30:00Z"))).toBe("Jan 1, 2027");
    expect(fromIst({ year: 2026, month: 2, day: 31, hour24: 0, minute: 0 })).toBeNull();
    expect(parseDdMmYyyy("12/12/2026")).toEqual({ year: 2026, month: 12, day: 12 });
    expect(parseDdMmYyyy("31/02/2026")).toBeNull();
  });

  it("defaults to the next 12:00 AM IST", () => {
    expect(defaultPublishAt(NOW).toISOString()).toBe(ist(11, 0).toISOString());
    // At 11:45 PM the next midnight is only 15 minutes away, so it is the one after.
    expect(defaultPublishAt(ist(10, 23, 45)).toISOString()).toBe(ist(12, 0).toISOString());
  });
});

describe("refused times", () => {
  it("refuses the past and anything less than 30 minutes ahead", () => {
    expect(timeProblem(ist(10, 8, 0), NOW)).toBe("That time has passed. Pick a time in the future.");
    expect(timeProblem(ist(10, 9, 20), NOW)).toBe("Pick a time at least 30 minutes from now.");
    expect(timeProblem(ist(10, 9, 30), NOW)).toBeNull();
  });
});

describe("the 6-hour rule", () => {
  const busy: Busy[] = [{ at: ist(12, 0), title: "Every FAILED Phone OS Explained in 10 Minutes", projectId: "p-other", source: "studio" }];

  it("finds a clash inside 6 hours either side, and none at exactly 6 hours", () => {
    expect(findClash(ist(12, 5, 59), busy)).not.toBeNull();
    expect(findClash(ist(11, 18, 1), busy)).not.toBeNull();
    expect(findClash(ist(12, 6, 0), busy)).toBeNull();
    expect(findClash(ist(11, 18, 0), busy)).toBeNull();
    // A video never clashes with itself.
    expect(findClash(ist(12, 0), busy, "p-other")).toBeNull();
  });

  it("offers the next free 6-hour block (12:00 AM → 6:00 AM)", () => {
    expect(nextFreeSlot(ist(12, 0), busy, NOW).toISOString()).toBe(ist(12, 6).toISOString());
    expect(nextFreeSlot(ist(12, 2, 15), busy, NOW).toISOString()).toBe(ist(12, 6).toISOString());
    expect(nextBlock(ist(12, 18)).toISOString()).toBe(ist(13, 0).toISOString());
    const two: Busy[] = [...busy, { at: ist(12, 7), title: "Other", source: "youtube" }];
    expect(nextFreeSlot(ist(12, 0), two, NOW).toISOString()).toBe(ist(12, 18).toISOString());
  });

  it("writes the red box like the plan", () => {
    const c = clashInfo(ist(12, 0), busy, NOW, "Handset Graveyard");
    expect(c!.text).toBe(
      "Another video on Handset Graveyard is set for 12/12/2026 at 12:00 AM IST ('Every FAILED Phone OS Explaine…'). Videos must be at least 6 hours apart. Next free slot: 12/12/2026 at 6:00 AM IST.",
    );
    expect(clashInfo(ist(13, 0), busy, NOW, "Handset Graveyard")).toBeNull();
  });

  it("the next free slot is never in the past or under 30 minutes away", () => {
    expect(nextFreeSlot(ist(10, 9, 10), [], NOW).toISOString()).toBe(ist(10, 12).toISOString());
  });

  it("marks items less than 6 hours apart on the board", () => {
    const s = tooClose([
      { id: "a", at: ist(12, 0) },
      { id: "b", at: ist(12, 5) },
      { id: "c", at: ist(13, 0) },
      { id: "d", at: null },
    ]);
    expect([...s].sort()).toEqual(["a", "b"]);
  });

  it("says how long until it goes live", () => {
    expect(goesLiveIn(ist(12, 13), NOW)).toBe("Goes live in 2 days 4 h.");
    expect(goesLiveIn(ist(10, 12, 10), NOW)).toBe("Goes live in 3 h 10 min.");
  });
});
