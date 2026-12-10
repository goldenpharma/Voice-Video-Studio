import { describe, expect, it } from "vitest";
import { COMING_LATER, NEW_VIDEO, isActive, titleForPath } from "@/components/shell/nav";

describe("Phase 2 replaces the Phase 1 placeholders", () => {
  it("New video and Channels are real pages now, not coming-later cards", () => {
    expect(COMING_LATER.new).toBeUndefined();
    expect(COMING_LATER.channels).toBeUndefined();
    expect(COMING_LATER.shorts).toBeUndefined();
    expect(NEW_VIDEO.href).toBe("/projects/new");
  });

  it("names project pages in the breadcrumb", () => {
    expect(titleForPath("/projects/new")).toBe("New video");
    expect(titleForPath("/projects/11111111-1111-4111-8111-111111111111")).toBe("Video");
    expect(titleForPath("/channels/handset-graveyard")).toBe("Channels");
    expect(isActive("/channels/handset-graveyard", "/channels")).toBe(true);
  });
});
