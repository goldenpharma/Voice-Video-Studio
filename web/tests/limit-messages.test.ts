import { describe, expect, it } from "vitest";
import { dismissKey, hasClaudeButtons, istDay, limitBanners } from "@/lib/limit-messages";
import type { MeterReading } from "@/lib/budget-status";

const paid = (level: MeterReading["level"], percent: number): MeterReading => ({ meter: "paid", spentInr: percent * 10, capInr: 1000, level, percent });
const claude = (level: MeterReading["level"], percent: number): MeterReading => ({ meter: "claude", spentInr: percent * 95, capInr: 9500, level, percent, usdRate: 95 });

describe("one limit banner pair for the app", () => {
  it("amber at 80% (dismissible), red at 100% (not dismissible)", () => {
    expect(limitBanners({ paid: paid("ok", 50), claude: claude("ok", 1) }, "/")).toEqual([]);
    expect(limitBanners({ paid: paid("warn", 80), claude: claude("ok", 1) }, "/")).toEqual([
      { meter: "paid", tone: "amber", text: "You have used 80% of this month's ₹1,000 for paid services.", dismissible: true },
    ]);
    expect(limitBanners({ paid: paid("stopped", 100), claude: claude("ok", 1) }, "/")).toEqual([
      {
        meter: "paid",
        tone: "red",
        text: "This month's ₹1,000 limit is reached. Paid voices, AI pictures, AI clips and AI music are stopped. Free tools still work. The owner can raise the limit in Settings.",
        dismissible: false,
      },
    ]);
  });

  it("the Claude pair shows only on screens with Claude buttons", () => {
    const m = { paid: paid("ok", 1), claude: claude("stopped", 100) };
    expect(limitBanners(m, "/voice")).toEqual([]);
    expect(limitBanners(m, "/usage")).toEqual([]);
    expect(limitBanners(m, "/research")[0]).toMatchObject({ meter: "claude", tone: "red", dismissible: false, text: "This month's $100 Claude credit is used up. Claude buttons are stopped. Everything else still works. The owner can raise the limit in Settings." });
    expect(limitBanners({ paid: paid("ok", 1), claude: claude("warn", 85) }, "/projects/abc")[0]).toMatchObject({ tone: "amber", text: "You have used 85% of this month's $100 Claude credit." });
    expect(hasClaudeButtons("/shorts")).toBe(true);
    expect(hasClaudeButtons("/settings")).toBe(false);
  });

  it("a dismissed amber banner comes back the next IST day", () => {
    expect(istDay(new Date("2026-12-16T18:29:00Z"))).toBe("2026-12-16");
    expect(istDay(new Date("2026-12-16T18:30:00Z"))).toBe("2026-12-17");
    expect(dismissKey("paid", new Date("2026-12-16T10:00:00Z"))).toBe("dhamaka-limit-dismissed-paid-2026-12-16");
  });

  it("no meters, no banner", () => {
    expect(limitBanners(null, "/")).toEqual([]);
  });
});
