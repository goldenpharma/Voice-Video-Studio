/** Money helpers without any wiring, so they can be tested against a real Postgres. */

import { formatINR } from "@/lib/format";

export type Meter = "paid" | "claude" | "modal";

export type ReserveInput = {
  meter: Meter;
  provider: string;
  action: string;
  amountInr: number;
  amountUsd?: number | null;
  projectId?: string | null;
  userId?: string | null;
};

/** `videoCap` is set when the refusal is the per-video cap (owner rule G1), not the monthly one. */
export type ReserveResult =
  | { ok: true; id: string }
  | { ok: false; reason: "cap_reached" | "failed"; message: string; videoCap?: { spentInr: number; capInr: number } };

export type SettleInput = {
  amountInr: number;
  amountUsd?: number | null;
  units?: number | null;
  unitLabel?: string | null;
  jobId?: string | null;
  note?: string | null;
};

export type BudgetBackend = {
  reserve(args: {
    p_meter: Meter;
    p_provider: string;
    p_action: string;
    p_amount_inr: number;
    p_amount_usd: number | null;
    p_project: string | null;
    p_user: string | null;
  }): Promise<{ id: string } | { error: { message: string } }>;
  /** Updates one ledger row only if it is still in `onlyIfStatus`; returns rows changed. */
  updateRow(id: string, patch: Record<string, unknown>, onlyIfStatus: "reserved" | "released"): Promise<number>;
};

export const CAP_REACHED_MESSAGE = "This would go over your monthly limit, so it was stopped. The owner can raise the limit in Settings.";

/** The plain message for a per-video cap refusal (owner rule G1). */
export function videoCapMessage(spentInr: number, capInr: number): string {
  return `This video would go over its ${formatINR(capInr)} limit (spent ${formatINR(spentInr)}). Raise the limit in Settings or stop here.`;
}

/** Reads the database refusal "video_cap_reached spent=12.5 cap=500"; null when it is not one. */
export function parseVideoCap(message: string): { spentInr: number; capInr: number } | null {
  if (!message.includes("video_cap_reached")) return null;
  const spent = Number(/spent=(-?[0-9.]+)/.exec(message)?.[1]);
  const cap = Number(/cap=(-?[0-9.]+)/.exec(message)?.[1]);
  return { spentInr: Number.isFinite(spent) ? spent : 0, capInr: Number.isFinite(cap) ? cap : 0 };
}

export function createBudget(backend: BudgetBackend) {
  return {
    async reserveSpend(input: ReserveInput): Promise<ReserveResult> {
      if (!Number.isFinite(input.amountInr) || input.amountInr < 0) {
        return { ok: false, reason: "failed", message: "The cost could not be worked out." };
      }
      const amountInr = Math.round(input.amountInr * 100) / 100;
      const res = await backend.reserve({
        p_meter: input.meter,
        p_provider: input.provider,
        p_action: input.action,
        p_amount_inr: amountInr,
        p_amount_usd: input.amountUsd ?? null,
        p_project: input.projectId ?? null,
        p_user: input.userId ?? null,
      });
      if ("error" in res) {
        const video = parseVideoCap(res.error.message);
        if (video) return { ok: false, reason: "cap_reached", message: videoCapMessage(video.spentInr, video.capInr), videoCap: video };
        if (res.error.message.includes("cap_reached")) return { ok: false, reason: "cap_reached", message: CAP_REACHED_MESSAGE };
        return { ok: false, reason: "failed", message: "Could not check the budget. Nothing was spent." };
      }
      return { ok: true, id: res.id };
    },

    /**
     * Records the real cost when the job reports usage. A late report for a reservation already given back (the job
     * was timed out, then reported after all) still records the real cost: money spent is never lost (rule 4).
     */
    async settleSpend(id: string, real: SettleInput): Promise<boolean> {
      const patch = {
        status: "final",
        amount_inr: Math.round(real.amountInr * 100) / 100,
        amount_usd: real.amountUsd ?? null,
        units: real.units ?? null,
        unit_label: real.unitLabel ?? null,
        job_id: real.jobId ?? null,
        note: real.note ?? null,
        settled_at: new Date().toISOString(),
      };
      if ((await backend.updateRow(id, patch, "reserved")) === 1) return true;
      return (await backend.updateRow(id, patch, "released")) === 1;
    },

    /** Gives a reservation back (the job failed or was cancelled). */
    async releaseSpend(id: string): Promise<boolean> {
      const changed = await backend.updateRow(id, { status: "released", settled_at: new Date().toISOString() }, "reserved");
      return changed === 1;
    },
  };
}
