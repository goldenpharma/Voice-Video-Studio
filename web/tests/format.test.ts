import { describe, expect, it } from "vitest";
import { formatAgo, formatBytes, formatDate, formatDuration, formatExpiresIn, formatINR, formatTime, formatUSD, meterAmounts, percentUsed, usdToInr } from "@/lib/format";

describe("formatINR", () => {
  it("uses Indian grouping", () => {
    expect(formatINR(125000)).toBe("₹1,25,000");
    expect(formatINR(1000)).toBe("₹1,000");
    expect(formatINR(10000000)).toBe("₹1,00,00,000");
    expect(formatINR(0)).toBe("₹0");
  });
  it("shows paise only under ₹100", () => {
    expect(formatINR(12.5)).toBe("₹12.50");
    expect(formatINR(12)).toBe("₹12");
    expect(formatINR(150.75)).toBe("₹151");
  });
  it("converts USD at the rate", () => {
    expect(usdToInr(1, 95)).toBe(95);
    expect(usdToInr(0.15, 95)).toBe(14.25);
  });
});

describe("dates and times (IST)", () => {
  it("formats dates DD/MM/YYYY", () => {
    expect(formatDate("2026-12-09T05:00:00Z")).toBe("09/12/2026");
    // 20:00 UTC on 8 Dec is already 9 Dec in India
    expect(formatDate("2026-12-08T20:00:00Z")).toBe("09/12/2026");
  });
  it("formats 12-hour IST times", () => {
    expect(formatTime("2026-12-08T18:30:00Z")).toBe("12:00 AM IST");
    expect(formatTime("2026-12-09T09:45:00Z")).toBe("3:15 PM IST");
  });
});

describe("durations", () => {
  it("formats m:ss and h:mm:ss", () => {
    expect(formatDuration(561)).toBe("9:21");
    expect(formatDuration(5)).toBe("0:05");
    expect(formatDuration(3723)).toBe("1:02:03");
  });
  it("formats ago", () => {
    const now = new Date("2026-12-09T12:00:00Z");
    expect(formatAgo("2026-12-09T10:00:00Z", now)).toBe("2h ago");
    expect(formatAgo("2026-12-09T11:59:30Z", now)).toBe("just now");
    expect(formatAgo("2026-12-09T11:55:00Z", now)).toBe("5 min ago");
  });
  it("formats time left before deletion", () => {
    const now = new Date("2026-12-09T12:00:00Z");
    expect(formatExpiresIn("2026-12-09T17:20:00Z", now)).toEqual({ text: "Deleted in 5 h 20 min", soon: false });
    expect(formatExpiresIn("2026-12-09T14:00:00Z", now)).toEqual({ text: "Deleted in 2 h 0 min", soon: true });
    expect(formatExpiresIn(null, now)).toBeNull();
  });
  it("formats bytes", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(250 * 1024 * 1024)).toBe("250 MB");
  });
});

describe("budget meter text", () => {
  it("shows the Claude credit in dollars and other meters in rupees", () => {
    expect(formatUSD(0)).toBe("$0");
    expect(formatUSD(2.4)).toBe("$2.40");
    expect(meterAmounts({ meter: "claude", spentInr: 0, capInr: 9500, usdRate: 95 })).toBe("$0 of $100");
    expect(meterAmounts({ meter: "paid", spentInr: 820, capInr: 1000 })).toBe("₹820 of ₹1,000");
  });

  it("says how much is used once the warning level is reached", () => {
    expect(percentUsed(80)).toBe("80% used");
    expect(percentUsed(83.7)).toBe("83% used");
  });
});
