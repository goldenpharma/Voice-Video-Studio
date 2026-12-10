import { describe, expect, it } from "vitest";
import { computeBudgetStatus } from "@/lib/budget-status";
import { DEFAULT_SETTINGS, mergeSettings } from "@/lib/settings-schema";
import { isActive, titleForPath, COMING_LATER } from "@/components/shell/nav";

describe("computeBudgetStatus", () => {
  it("is ok under the warning level", () => expect(computeBudgetStatus(500, 1000, 80).level).toBe("ok"));
  it("warns at 80%", () => expect(computeBudgetStatus(800, 1000, 80).level).toBe("warn"));
  it("stops at 100%", () => expect(computeBudgetStatus(1000, 1000, 80)).toEqual({ level: "stopped", percent: 100 }));
  it("has no cap for the information-only meter", () => expect(computeBudgetStatus(5000, null, 80).level).toBe("ok"));
});

describe("settings merge", () => {
  it("uses stored values and falls back to defaults for bad ones", () => {
    const s = mergeSettings([
      { key: "budget_cap_inr", value: 1500 },
      { key: "usd_inr_rate", value: "oops" },
      { key: "unknown", value: 1 },
    ]);
    expect(s.budget_cap_inr).toBe(1500);
    expect(s.usd_inr_rate).toBe(DEFAULT_SETTINGS.usd_inr_rate);
  });
});

describe("nav", () => {
  it("titles and active state", () => {
    expect(titleForPath("/")).toBe("Home");
    expect(titleForPath("/settings")).toBe("Settings");
    expect(isActive("/settings", "/")).toBe(false);
    expect(isActive("/voices", "/voice")).toBe(false);
    expect(COMING_LATER.settings).toBeUndefined();
  });
});
