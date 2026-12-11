/** The 13-step project pipeline: names, order rules, status and the two-failures rule. Pure — no server imports. */

export type StepState = "todo" | "running" | "needs_owner" | "done" | "failed" | "skipped";
export type ProjectStatus = "draft" | "working" | "needs_approval" | "needs_attention" | "ready" | "scheduled" | "live" | "done";
export type Role = "owner" | "editor";

export type Step = {
  step_no: number;
  state: StepState;
  fail_count: number;
  summary: string | null;
  fail_what: string | null;
  fail_try: string | null;
  skip_reason: string | null;
  updated_at?: string;
  updated_by?: string | null;
};

export type StepInfo = { no: number; name: string; stop: 1 | 2 | 3 | null; tab: string; button: string };

/** Fixed step names (Phase 2 plan) and the tab each step's main button opens. */
export const STEPS: readonly StepInfo[] = [
  { no: 1, name: "Fact check", stop: null, tab: "script", button: "Open Script" },
  { no: 2, name: "Voiceover check", stop: null, tab: "voice", button: "Open Voice" },
  { no: 3, name: "Transcript for subtitles", stop: null, tab: "voice", button: "Open Voice" },
  { no: 4, name: "Scene plan", stop: 1, tab: "scenes", button: "Open Scenes" },
  { no: 5, name: "2-minute sample", stop: 2, tab: "build", button: "Open Build" },
  { no: 6, name: "Full video", stop: null, tab: "build", button: "Open Build" },
  { no: 7, name: "Quality check", stop: null, tab: "check", button: "Open Check" },
  { no: 8, name: "Thumbnails", stop: null, tab: "upload", button: "Open Upload" },
  { no: 9, name: "Titles", stop: null, tab: "upload", button: "Open Upload" },
  { no: 10, name: "Description", stop: null, tab: "upload", button: "Open Upload" },
  { no: 11, name: "Upload and schedule", stop: 3, tab: "upload", button: "Open Upload" },
  { no: 12, name: "After it goes live", stop: null, tab: "upload", button: "Open Upload" },
  { no: 13, name: "Wrap up", stop: null, tab: "upload", button: "Open Upload" },
];
export const STEP_COUNT = 13;

export function stepInfo(no: number): StepInfo {
  const s = STEPS[no - 1];
  if (!s) throw new Error("Unknown step");
  return s;
}

export function isStop(no: number): boolean {
  return stepInfo(no).stop !== null;
}

export const STATE_LABELS: Record<StepState, string> = {
  todo: "To do",
  running: "Working",
  needs_owner: "Waiting for owner",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  draft: "Draft",
  working: "Working",
  needs_approval: "Needs approval",
  needs_attention: "Needs attention",
  ready: "Ready",
  scheduled: "Scheduled",
  live: "Live",
  done: "Done",
};

const finished = (s: Step | undefined) => s?.state === "done" || s?.state === "skipped";
const approved = (s: Step | undefined) => s?.state === "done";

function byNo(steps: Step[]): Map<number, Step> {
  return new Map(steps.map((s) => [s.step_no, s]));
}

/** Steps that must be finished (done or skipped) before a STOP can be approved. */
const STOP_PREREQS: Record<number, number[]> = { 4: [1, 2, 3], 5: [4], 11: [7, 8, 9, 10] };

function missing(steps: Map<number, Step>, nos: number[], need: (s: Step | undefined) => boolean): number[] {
  return nos.filter((n) => !need(steps.get(n)));
}

/** True when a STOP step's earlier steps are finished (so it is ready for the owner). */
export function stopReady(steps: Step[], stopStep: number): boolean {
  const pre = STOP_PREREQS[stopStep];
  if (!pre) return false;
  const map = byNo(steps);
  return stopStep === 5 ? approved(map.get(4)) : missing(map, pre, finished).length === 0;
}

function namesOf(nos: number[]): string {
  const names = nos.map((n) => stepInfo(n).name);
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Order rule for a STOP step or a step that depends on one. Null when allowed. */
function orderProblem(steps: Map<number, Step>, no: number): string | null {
  if (no === 4) {
    const m = missing(steps, STOP_PREREQS[4]!, finished);
    return m.length ? `Finish or skip ${namesOf(m)} first.` : null;
  }
  if (no === 5 && !approved(steps.get(4))) return "Approve the scene plan (step 4) first.";
  if (no === 6 && !approved(steps.get(5))) return "The 2-minute sample (step 5) must be approved first.";
  if (no === 11) {
    const m = missing(steps, STOP_PREREQS[11]!, finished);
    return m.length ? `Finish ${namesOf(m)} first.` : null;
  }
  if ((no === 12 || no === 13) && !approved(steps.get(11))) return "Approve Upload and schedule (step 11) first.";
  return null;
}

export type StepAction = "done" | "skip" | "approve" | "changes" | "send" | "retry";

export type Check = { ok: true } | { ok: false; error: string };

/** Decides whether a member may do this to a step right now. Every refusal is a plain sentence. */
export function checkAction(steps: Step[], no: number, action: StepAction, role: Role, reason?: string): Check {
  const map = byNo(steps);
  const step = map.get(no);
  if (!step) return { ok: false, error: "That step is not here." };
  const stop = isStop(no);
  const no_ = (error: string): Check => ({ ok: false, error });

  switch (action) {
    case "done":
    case "skip": {
      if (stop) return no_(action === "skip" ? "A STOP step cannot be skipped." : "A STOP step is approved by the owner, not marked done.");
      if (step.state === "running") return no_("This step is working right now. Wait for it to finish.");
      if (step.state === "done" || step.state === "skipped") return no_("This step is already finished.");
      if (action === "skip" && !reason?.trim()) return no_("Type a short reason for skipping.");
      const problem = orderProblem(map, no);
      return problem ? no_(problem) : { ok: true };
    }
    case "approve":
    case "changes": {
      if (!stop) return no_("Only STOP steps need the owner's approval.");
      if (role !== "owner") return no_("Only the owner can approve this. Waiting for the owner.");
      if (step.state === "done") return no_("This step is already approved.");
      if (step.state === "running") return no_("This step is working right now. Wait for it to finish.");
      if (action === "changes") {
        if (step.state !== "needs_owner") return no_("There is nothing waiting for your approval here yet.");
        if (!reason?.trim()) return no_("Type what should change.");
        return { ok: true };
      }
      const problem = orderProblem(map, no);
      return problem ? no_(problem) : { ok: true };
    }
    case "send": {
      if (!stop) return no_("Only STOP steps are sent to the owner.");
      if (step.state !== "todo") return no_(step.state === "needs_owner" ? "This is already waiting for the owner." : "This step cannot be sent now.");
      const problem = orderProblem(map, no);
      return problem ? no_(problem) : { ok: true };
    }
    case "retry":
      return step.state === "failed" ? { ok: true } : no_("Only a failed step can be tried again.");
  }
}

export type StepChange = {
  state: StepState;
  /** A rule failure (e.g. the voiceover is too short): trying again would fail the same way, so no automatic retry. */
  noRetry?: boolean;
  summary?: string | null;
  failWhat?: string | null;
  failTry?: string | null;
  skipReason?: string | null;
};

export type AppliedChange = {
  steps: Step[];
  /** Rows that changed (the step itself plus any STOP that just became ready). */
  changed: Step[];
  /** The step that was asked to change, after the rules ran. */
  result: Step;
  /** True when a first failure was turned into one automatic retry. */
  autoRetry: boolean;
  /** STOP steps that just moved to "Waiting for owner". */
  promoted: number[];
};

/**
 * Applies one step change with the rules that every caller shares:
 * - a failure counts; the first failure becomes one automatic retry ("running"), the second stays "failed"
 *   with what failed and what to try instead (conventions C7 — never loop);
 * - "Try again" (failed -> todo) starts the count again;
 * - a STOP step whose earlier steps just became finished moves to "Waiting for owner".
 */
export function applyStepChange(steps: Step[], no: number, change: StepChange): AppliedChange {
  const before = steps.map((s) => ({ ...s }));
  const current = before.find((s) => s.step_no === no);
  if (!current) throw new Error("Unknown step");

  const next: Step = { ...current, state: change.state };
  let autoRetry = false;
  if (change.summary !== undefined) next.summary = change.summary;

  if (change.state === "failed") {
    next.fail_count = current.fail_count + 1;
    next.fail_what = change.failWhat ?? current.fail_what ?? "This step did not finish.";
    next.fail_try = change.failTry ?? current.fail_try ?? null;
    if (next.fail_count < 2 && !change.noRetry) {
      next.state = "running";
      autoRetry = true;
    }
  } else if (change.state === "done" || change.state === "skipped") {
    next.fail_count = 0;
    next.fail_what = null;
    next.fail_try = null;
    next.skip_reason = change.state === "skipped" ? (change.skipReason?.trim() ?? null) : null;
  } else if (change.state === "todo") {
    if (current.state === "failed") next.fail_count = 0;
    next.fail_what = null;
    next.fail_try = null;
    next.skip_reason = null;
    if (change.summary === undefined && current.state !== "needs_owner") next.summary = null;
  }

  const after = before.map((s) => (s.step_no === no ? next : s));
  const promoted: number[] = [];
  for (const stopNo of [4, 5, 11]) {
    if (stopNo === no) continue;
    const s = after.find((x) => x.step_no === stopNo);
    if (s?.state === "todo" && !stopReady(before, stopNo) && stopReady(after, stopNo)) {
      s.state = "needs_owner";
      promoted.push(stopNo);
    }
  }
  const changed = after.filter((s) => s.step_no === no || promoted.includes(s.step_no));
  return { steps: after, changed, result: next, autoRetry, promoted };
}

/** First step that is not finished; 13 when all are. */
export function currentStep(steps: Step[]): number {
  const sorted = [...steps].sort((a, b) => a.step_no - b.step_no);
  return sorted.find((s) => !finished(s))?.step_no ?? STEP_COUNT;
}

/** The stored project status, worked out from its steps (and planned publish time for Scheduled / Live). */
export function computeStatus(steps: Step[], plannedPublishAt: string | null, now: Date = new Date()): ProjectStatus {
  const map = byNo(steps);
  if (steps.length >= STEP_COUNT && steps.every(finished)) return "done";
  if (steps.some((s) => s.state === "failed")) return "needs_attention";
  if (steps.some((s) => s.state === "needs_owner")) return "needs_approval";
  if (steps.some((s) => s.state === "running")) return "working";
  if (approved(map.get(11))) {
    return plannedPublishAt && new Date(plannedPublishAt).getTime() <= now.getTime() ? "live" : "scheduled";
  }
  if (approved(map.get(6))) return "ready";
  return "draft";
}

/** Status to show: a scheduled video whose time has passed shows as Live without waiting for a write. */
export function displayStatus(status: ProjectStatus, plannedPublishAt: string | null, now: Date = new Date()): ProjectStatus {
  if (status === "scheduled" && plannedPublishAt && new Date(plannedPublishAt).getTime() <= now.getTime()) return "live";
  return status;
}

/** "Step 4 of 13 — Scene plan" */
export function stepLine(current: number): string {
  return `Step ${current} of ${STEP_COUNT} — ${stepInfo(current).name}`;
}

/** Plain activity sentence for a change. */
export function activityText(who: string, no: number, action: StepAction | "failed" | "auto", extra?: string | null): string {
  const name = stepInfo(no).name;
  const what = no === 4 ? "the scene plan" : no === 5 ? "the 2-minute sample" : no === 11 ? "the upload and schedule" : name;
  switch (action) {
    case "done":
      return `${who} marked ${name} done.`;
    case "skip":
      return `${who} skipped ${name}${extra ? `: ${extra}` : "."}`;
    case "approve":
      return `${who} approved ${what}.`;
    case "changes":
      return `${who} asked for changes to ${what}${extra ? `: ${extra}` : "."}`;
    case "send":
      return `${who} sent ${what} to the owner.`;
    case "retry":
      return `${who} asked to try ${name} again.`;
    case "failed":
      return `${name} failed${extra ? `: ${extra}` : "."}`;
    case "auto":
      return `${name}${extra ? `: ${extra}` : " changed."}`;
  }
}

/** Fresh set of 13 "To do" steps. */
export function freshSteps(): Step[] {
  return STEPS.map((s) => ({
    step_no: s.no,
    state: "todo" as const,
    fail_count: 0,
    summary: null,
    fail_what: null,
    fail_try: null,
    skip_reason: null,
  }));
}
