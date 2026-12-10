/**
 * The spending guard for paid job types (rule 4, Phase 17). Pure — used by startJob and by the guard-review tests.
 * A paid job is only ever started through startJob with a `spend` block, so the money is reserved (and the cap checked)
 * before anything is sent.
 */
import { JOB_TYPES, type JobTypeDef } from "@/lib/job-types";
import { PROVIDERS, type VoiceProvider } from "@/lib/voice-core";

export const PAID_WITHOUT_SPEND_MESSAGE = "This paid action had no cost worked out, so it was stopped. Nothing was spent.";

export function isPaidProvider(provider: unknown): boolean {
  return typeof provider === "string" && provider in PROVIDERS && PROVIDERS[provider as VoiceProvider].paid;
}

/** True when this start would run a paid action without reserving money first. */
export function paidWithoutSpend(def: Pick<JobTypeDef, "paid">, input: Record<string, unknown> | undefined, spend: unknown): boolean {
  if (spend) return false;
  if (def.paid === "always") return true;
  if (def.paid === "by_provider") return isPaidProvider(input?.provider);
  return false;
}

/** Every job type marked paid, for the guard review and the build check. */
export function paidJobTypes(): { type: string; paid: "always" | "by_provider" }[] {
  return Object.entries(JOB_TYPES as Record<string, JobTypeDef>)
    .filter(([, d]) => d.paid)
    .map(([type, d]) => ({ type, paid: d.paid as "always" | "by_provider" }));
}
