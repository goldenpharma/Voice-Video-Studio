// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { JobButton } from "@/components/jobs/JobButton";

describe("job buttons when the worker is not connected", () => {
  it("owner sees the grey card instead of the button", () => {
    render(
      <JobButton connected={false} isOwner onClick={vi.fn()}>
        Make voice
      </JobButton>,
    );
    expect(screen.queryByRole("button", { name: "Make voice" })).toBeNull();
    expect(screen.getByText((_, el) => el?.tagName === "P" && Boolean(el.textContent?.endsWith("Not connected yet — add your key in Settings")))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings?tab=keys#key-card-worker");
  });

  it("editor is told to ask the owner", () => {
    render(
      <JobButton connected={false} isOwner={false}>
        Make voice
      </JobButton>,
    );
    expect(screen.getByText("Not connected yet — ask the owner to add the key in Settings")).toBeInTheDocument();
  });

  it("connected: a normal button", () => {
    const onClick = vi.fn();
    render(
      <JobButton connected isOwner onClick={onClick}>
        Make voice
      </JobButton>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Make voice" }));
    expect(onClick).toHaveBeenCalled();
  });

  it("no screen calls the job routes from a plain button (they must use JobButton or the Worker Test)", () => {
    const root = path.resolve(__dirname, "../src");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".tsx")) files.push(p);
      }
    };
    walk(root);
    const starters = files.filter((f) => /fetch\(\s*["'`]\/api\/jobs["'`]\s*,\s*\{\s*method:\s*["']POST/.test(readFileSync(f, "utf8")));
    for (const f of starters) expect(readFileSync(f, "utf8"), f).toContain("JobButton");
  });
});
