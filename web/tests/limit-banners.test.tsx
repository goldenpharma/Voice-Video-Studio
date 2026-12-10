// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LimitBanners } from "@/components/shell/LimitBanners";
import type { MeterReading } from "@/lib/budget-status";

const reading = (meter: "paid" | "claude", level: MeterReading["level"], percent: number): MeterReading => ({ meter, spentInr: 0, capInr: meter === "paid" ? 1000 : 9500, level, percent, usdRate: 95 });

beforeEach(() => window.localStorage.clear());

describe("limit banners under the top bar", () => {
  it("the amber one hides for the day; the red one cannot be hidden", async () => {
    const { unmount } = render(<LimitBanners meters={{ paid: reading("paid", "warn", 82), claude: reading("claude", "stopped", 100) }} pathname="/research" />);
    expect(screen.getByTestId("limit-banner-paid")).toHaveTextContent("You have used 82% of this month's ₹1,000 for paid services.");
    expect(screen.getByTestId("limit-banner-claude")).toHaveTextContent("Claude buttons are stopped");
    expect(screen.getAllByRole("button", { name: "Hide for today" })).toHaveLength(1);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Hide for today" })));
    expect(screen.queryByTestId("limit-banner-paid")).toBeNull();
    expect(screen.getByTestId("limit-banner-claude")).toBeInTheDocument();
    unmount();
    render(<LimitBanners meters={{ paid: reading("paid", "warn", 82), claude: reading("claude", "ok", 1) }} pathname="/" />);
    await act(async () => {});
    expect(screen.queryByTestId("limit-banner-paid")).toBeNull(); // still hidden today
  });
});
