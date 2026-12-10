// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LimitBanners } from "@/components/shell/LimitBanner";
import { claudeLimitLine, hasClaudeButtons, paidLimitLine } from "@/lib/limit-messages";
import type { MeterReading } from "@/lib/budget-status";

// Phase 17 task 4: one set of limit words for the banner under the top bar and the notes beside paid/Claude buttons.

const paid = (spentInr: number, level: MeterReading["level"]): MeterReading => ({ meter: "paid", spentInr, capInr: 1000, level, percent: spentInr / 10 });
const claude = (percent: number, level: MeterReading["level"]): MeterReading => ({ meter: "claude", spentInr: percent * 95, capInr: 9500, level, percent, usdRate: 95 });

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("limit words", () => {
  it("are amber at 80% and red at 100%, for paid services and the Claude credit", () => {
    expect(paidLimitLine("warn", 80, 1000)).toEqual({ tone: "amber", text: "You have used 80% of this month's ₹1,000 for paid services." });
    expect(paidLimitLine("stopped", 100, 1000)).toEqual({
      tone: "red",
      text: "This month's ₹1,000 limit is reached. Paid voices, AI pictures, AI clips and AI music are stopped. Free tools still work. The owner can raise the limit in Settings.",
    });
    expect(paidLimitLine("ok", 10, 1000)).toBeNull();
    expect(claudeLimitLine("warn", 83.9, 100)).toEqual({ tone: "amber", text: "You have used 83% of this month's $100 Claude credit." });
    expect(claudeLimitLine("stopped", 100, 100)?.tone).toBe("red");
  });
  it("knows which screens have Claude buttons", () => {
    expect(hasClaudeButtons("/research")).toBe(true);
    expect(hasClaudeButtons("/projects/abc")).toBe(true);
    expect(hasClaudeButtons("/shorts")).toBe(true);
    expect(hasClaudeButtons("/voice")).toBe(false);
    expect(hasClaudeButtons("/")).toBe(false);
  });
});

describe("LimitBanners", () => {
  it("shows nothing under 80%", () => {
    const { container } = render(<LimitBanners paid={paid(100, "ok")} claude={claude(10, "ok")} pathname="/" />);
    expect(container.textContent).toBe("");
  });

  it("lets the amber banner be hidden for the day", () => {
    render(<LimitBanners paid={paid(820, "warn")} claude={claude(10, "ok")} pathname="/" />);
    expect(screen.getByTestId("limit-banner-paid-amber")).toHaveTextContent("You have used 82%");
    fireEvent.click(screen.getByRole("button", { name: "Hide this message for today" }));
    expect(screen.queryByTestId("limit-banner-paid-amber")).toBeNull();
    cleanup();
    render(<LimitBanners paid={paid(830, "warn")} claude={claude(10, "ok")} pathname="/" />);
    expect(screen.queryByTestId("limit-banner-paid-amber")).toBeNull();
  });

  it("never lets the red banner be hidden", () => {
    render(<LimitBanners paid={paid(1000, "stopped")} claude={claude(10, "ok")} pathname="/" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Free tools still work");
    expect(screen.queryByRole("button", { name: "Hide this message for today" })).toBeNull();
  });

  it("shows the Claude banner only on screens with Claude buttons", () => {
    render(<LimitBanners paid={paid(0, "ok")} claude={claude(100, "stopped")} pathname="/voice" />);
    expect(screen.queryByTestId("limit-banner-claude-red")).toBeNull();
    cleanup();
    render(<LimitBanners paid={paid(0, "ok")} claude={claude(100, "stopped")} pathname="/research" />);
    expect(screen.getByTestId("limit-banner-claude-red")).toHaveTextContent("This month's $100 Claude credit is used up");
  });
});
