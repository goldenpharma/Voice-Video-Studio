// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { JobCardView } from "@/components/jobs/JobView";
import type { JobView } from "@/lib/jobs-core";

const job = (extra: Partial<JobView> = {}): JobView => ({
  id: "j1",
  title: "Making voice for 'Dead Phone Carriers'",
  status: "running",
  percent: 25,
  message: "Making voice — paragraph 3 of 12",
  errorCode: null,
  errorWhat: null,
  errorTry: null,
  projectId: "p1",
  projectTitle: "Dead Phone Carriers",
  startedBy: "Sidfiy",
  createdAt: new Date(Date.now() - 65_000).toISOString(),
  startedAt: new Date(Date.now() - 65_000).toISOString(),
  finishedAt: null,
  attempt: 1,
  quiet: false,
  result: null,
  ...extra,
});

describe("job card", () => {
  it("shows the plain sentence, progress, elapsed time, Open video and Stop", () => {
    render(<JobCardView job={job()} onStop={vi.fn()} showMeta />);
    expect(screen.getByText("Making voice — paragraph 3 of 12")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText("Working")).toBeInTheDocument();
    // Exactly the elapsed time: the start time ("1:06 pm") can share these digits when the test runs near 1:06 IST.
    expect(screen.getByText(/^1:0[5-6]$/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open video/ })).toHaveAttribute("href", "/projects/p1");
    expect(screen.getByText(/Sidfiy/)).toBeInTheDocument();
  });

  it("asks before stopping", async () => {
    const onStop = vi.fn(async () => {});
    render(<JobCardView job={job()} onStop={onStop} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("dialog", { name: "Stop this job?" })).toBeInTheDocument();
    expect(onStop).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Stop" }).at(-1)!);
    await waitFor(() => expect(onStop).toHaveBeenCalledTimes(1));
  });

  it("says 'Still working… no news for a while.' when quiet", () => {
    render(<JobCardView job={job({ quiet: true })} />);
    expect(screen.getByText("Still working… no news for a while.")).toBeInTheDocument();
  });

  it("failed: what failed, what to try instead, Try again; no Stop", () => {
    const onRetry = vi.fn(async () => {});
    render(
      <JobCardView
        job={job({ status: "failed", errorWhat: "The worker did not answer.", errorTry: "Try again in a minute.", errorCode: "worker_unreachable" })}
        onRetry={onRetry}
        onStop={vi.fn()}
      />,
    );
    expect(screen.getByText("The worker did not answer.")).toBeInTheDocument();
    expect(screen.getByText("Try this instead: Try again in a minute.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("done shows the result in place of the bar", () => {
    render(<JobCardView job={job({ status: "done", percent: 100 })} done={<p>Voice ready</p>} />);
    expect(screen.getByText("Voice ready")).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
  });
});

describe("JobProgress live updates (Phase 9 fix)", () => {
  it("hands every fresh poll to onUpdate, so a 'minutes left' line follows the live percent", async () => {
    vi.resetModules();
    const answers = [job({ percent: 40 }), job({ percent: 70 })];
    vi.doMock("@/components/jobs/api", () => ({
      fetchJob: vi.fn(async () => answers.shift() ?? job({ percent: 70 })),
      retryJob: vi.fn(),
      stopJob: vi.fn(),
    }));
    vi.doMock("@/components/ui", async (orig) => ({ ...(await orig<object>()), useToast: () => vi.fn() }));
    const { JobProgress } = await import("@/components/jobs/JobProgress");
    const seen: number[] = [];
    render(<JobProgress jobId="j1" initial={job({ percent: 10 })} onUpdate={(j) => seen.push(j.percent)} />);
    await waitFor(() => expect(seen).toContain(40));
    expect(seen.every((p) => p >= 40)).toBe(true);
    vi.doUnmock("@/components/jobs/api");
    vi.doUnmock("@/components/ui");
  });
});
