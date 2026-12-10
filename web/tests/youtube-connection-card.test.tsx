// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

// Tidy-up item 12: Disconnect asks first; nothing is disconnected until the owner confirms.

const disconnect = vi.fn(async (slug: string) => ({ ok: true as const, data: undefined, slug }));
vi.mock("@/app/(app)/channels/actions", () => ({ disconnectYouTubeAction: (slug: string) => disconnect(slug) }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { YouTubeConnectionCard } = await import("@/components/channels/YouTubeConnectionCard");
const { ToastProvider } = await import("@/components/ui");

const data = { clientReady: true, connected: true, youtubeChannelId: "UC123", youtubeChannelTitle: "Handset Graveyard", connectedAt: "2026-12-01T00:00:00Z", mismatch: false };

describe("YouTube connection card", () => {
  it("Disconnect asks for confirmation; Keep connected does nothing; confirming disconnects", async () => {
    render(
      <ToastProvider>
        <YouTubeConnectionCard slug="handset-graveyard" name="Handset Graveyard" data={data} message={null} />
      </ToastProvider>,
    );
    await act(async () => fireEvent.click(screen.getByTestId("yt-disconnect")));
    expect(screen.getByRole("dialog")).toHaveTextContent("Disconnect Handset Graveyard from YouTube?");
    expect(disconnect).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByTestId("yt-disconnect-cancel")));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(disconnect).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByTestId("yt-disconnect")));
    await act(async () => fireEvent.click(screen.getByTestId("yt-disconnect-confirm")));
    expect(disconnect).toHaveBeenCalledWith("handset-graveyard");
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
