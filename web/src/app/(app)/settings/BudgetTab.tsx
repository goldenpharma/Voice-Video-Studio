"use client";

import { useState, useTransition } from "react";
import { Button, Card, CardHint, CardTitle, TextField, useToast } from "@/components/ui";
import { BudgetMeter } from "@/components/shell/BudgetMeter";
import type { StudioSettings } from "@/lib/settings-schema";
import type { MeterReading } from "@/lib/budget-status";
import { formatINR } from "@/lib/format";
import { saveBudgetAction } from "./actions";

type Fields = "budget_cap_inr" | "budget_warn_percent" | "usd_inr_rate" | "claude_cap_usd" | "ai_clips_per_video";

const FIELDS: { key: Fields; label: string; hint: string; step: string }[] = [
  { key: "budget_cap_inr", label: "Monthly cap for paid services (₹)", hint: "Paid voices, Sarvam and AI clips stop at this amount.", step: "1" },
  { key: "budget_warn_percent", label: "Warning level (%)", hint: "The meter turns amber at this point.", step: "1" },
  { key: "usd_inr_rate", label: "₹ per $", hint: "Used to show dollar prices in rupees.", step: "0.01" },
  { key: "claude_cap_usd", label: "Claude credit limit ($)", hint: "Claude work stops at this amount each month.", step: "1" },
  { key: "ai_clips_per_video", label: "AI clips per video", hint: "Most AI video clips allowed in one video.", step: "1" },
];

export function BudgetTab({
  settings,
  meters,
}: {
  settings: StudioSettings;
  meters: { paid: MeterReading; claude: MeterReading; modal: MeterReading } | null;
}) {
  const toast = useToast();
  const [values, setValues] = useState<Record<Fields, string>>(
    () => Object.fromEntries(FIELDS.map((f) => [f.key, String(settings[f.key])])) as Record<Fields, string>,
  );
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveBudgetAction({
        budget_cap_inr: Number(values.budget_cap_inr),
        budget_warn_percent: Number(values.budget_warn_percent),
        usd_inr_rate: Number(values.usd_inr_rate),
        claude_cap_usd: Number(values.claude_cap_usd),
        ai_clips_per_video: Number(values.ai_clips_per_video),
      });
      if (r.ok) toast("Budget saved.");
      else setError({ field: r.field, text: r.error });
    });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardTitle>Limits</CardTitle>
        <CardHint>Changes apply to the next paid action.</CardHint>
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {FIELDS.map((f) => (
            <TextField
              key={f.key}
              label={f.label}
              hint={f.hint}
              type="number"
              inputMode="decimal"
              min={0}
              step={f.step}
              value={values[f.key]}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              error={error?.field === f.key ? error.text : null}
            />
          ))}
          {error && !error.field ? <p className="text-sm text-accent">{error.text}</p> : null}
          <Button type="submit" loading={pending}>
            Save
          </Button>
        </form>
      </Card>
      <Card>
        <CardTitle>This month</CardTitle>
        <CardHint>Totals for the current month (India time).</CardHint>
        {meters ? (
          <div className="mt-4 space-y-4">
            <BudgetMeter reading={meters.paid} label="Paid services" />
            <BudgetMeter reading={meters.claude} label="Claude credit" />
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-zinc-500 dark:text-zinc-400">Worker free credit (information only)</span>
              <span className="tabular-nums">{formatINR(meters.modal.spentInr)}</span>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">Totals could not be read right now.</p>
        )}
      </Card>
    </div>
  );
}
