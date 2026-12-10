// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeProvider } from "next-themes";
import { AppShell } from "@/components/shell/AppShell";
import type { MeterReading } from "@/lib/budget-status";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const reading = (spentInr: number, level: MeterReading["level"]): MeterReading => ({
  meter: "paid",
  spentInr,
  capInr: 1000,
  level,
  percent: spentInr / 10,
});

function renderShell(role: "owner" | "editor", paid = reading(0, "ok")) {
  return render(
    <ThemeProvider attribute="class" defaultTheme="dark">
      <AppShell member={{ name: "Sidfiy", email: "o@x.com", role }} meters={{ paid, claude: { ...reading(0, "ok"), meter: "claude", capInr: 9500 } }}>
        <p>content</p>
      </AppShell>
    </ThemeProvider>,
  );
}

describe("AppShell", () => {
  it("shows Settings to the owner only", () => {
    const { unmount } = renderShell("owner");
    expect(screen.getAllByRole("link", { name: "Settings" }).length).toBeGreaterThan(0);
    unmount();
    renderShell("editor");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });

  it("shows the monthly meter and stops paid actions at 100%", () => {
    renderShell("owner", reading(1000, "stopped"));
    expect(screen.getByText("Paid actions stopped")).toBeInTheDocument();
    expect(screen.getAllByText(/₹1,000 of ₹1,000/).length).toBeGreaterThan(0);
  });

  it("opens the phone drawer from the menu button", () => {
    renderShell("editor");
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeInTheDocument();
  });
});
