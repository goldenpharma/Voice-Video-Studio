// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Button, CostTag, Dialog, ErrorState, NotConnected, ProgressBar } from "@/components/ui";

describe("ui primitives", () => {
  it("CostTag shows the rupee cost", () => {
    render(<CostTag inr={12} />);
    expect(screen.getByText("About ₹12")).toBeInTheDocument();
  });

  it("NotConnected words differ for owner and editor", () => {
    const { rerender } = render(<NotConnected isOwner />);
    expect(screen.getByText("Not connected yet — add your key in Settings")).toBeInTheDocument();
    rerender(<NotConnected isOwner={false} />);
    expect(screen.getByText("Not connected yet — ask the owner to add the key in Settings")).toBeInTheDocument();
  });

  it("ProgressBar clamps and labels", () => {
    render(<ProgressBar value={3} max={12} label="Making voice — paragraph 3 of 12" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
  });

  it("Button shows busy state", () => {
    render(<Button loading>Save</Button>);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("ErrorState offers Try again", () => {
    const retry = vi.fn();
    render(<ErrorState reason="Could not save." fix="Check your connection." onRetry={retry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalled();
  });

  it("Dialog closes on Escape", () => {
    const close = vi.fn();
    render(
      <Dialog open onClose={close} title="Add member">
        <p>Body</p>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Add member" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalled();
  });
});
