"use client";

import { useState, useTransition } from "react";
import { Button, Card, CardHint, CardTitle, TextField, useToast } from "@/components/ui";
import { BudgetMeter } from "@/components/shell/BudgetMeter";
import type { StudioSettings } from "@/lib/settings-schema";
import type { MeterReading } from "@/lib/budget-status";
import { formatINR } from "@/lib/format";
import { saveBudgetAction, saveClaudePricesAction, saveGeminiAction } from "./actions";
import { saveAiSettingsAction } from "./runpod-actions";

type Fields = "budget_cap_inr" | "budget_warn_percent" | "usd_inr_rate" | "claude_cap_usd" | "ai_clips_per_video" | "per_video_cap_inr";

const FIELDS: { key: Fields; label: string; hint: string; step: string }[] = [
  { key: "budget_cap_inr", label: "Monthly cap for paid services (₹)", hint: "Paid voices, Sarvam and AI clips stop at this amount.", step: "1" },
  { key: "budget_warn_percent", label: "Warning level (%)", hint: "The meter turns amber at this point.", step: "1" },
  { key: "usd_inr_rate", label: "₹ per $", hint: "Used to show dollar prices in rupees.", step: "0.01" },
  { key: "claude_cap_usd", label: "Claude credit limit ($)", hint: "Claude work stops at this amount each month.", step: "1" },
  { key: "ai_clips_per_video", label: "AI clips per video", hint: "Most AI video clips allowed in one video (0 to 5).", step: "1" },
  { key: "per_video_cap_inr", label: "Spend limit per video (₹)", hint: "Paid services and Claude together, for one video. Anything that would go over it stops first.", step: "1" },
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
        per_video_cap_inr: Number(values.per_video_cap_inr),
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
      <ClaudePricesCard settings={settings} />
      <AiSettingsCard settings={settings} />
      <GeminiCard settings={settings} />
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

type PriceFields = "claude_price_in_usd_per_mtok" | "claude_price_out_usd_per_mtok" | "claude_search_usd_per_1000";

const PRICE_FIELDS: { key: PriceFields; label: string }[] = [
  { key: "claude_price_in_usd_per_mtok", label: "Input price ($ per million tokens)" },
  { key: "claude_price_out_usd_per_mtok", label: "Output price ($ per million tokens)" },
  { key: "claude_search_usd_per_1000", label: "Web search price ($ per 1,000 searches)" },
];

/** Claude model name and prices: every Research and Fact check cost tag uses these. */
function ClaudePricesCard({ settings }: { settings: StudioSettings }) {
  const toast = useToast();
  const [model, setModel] = useState(settings.claude_model);
  const [prices, setPrices] = useState<Record<PriceFields, string>>(
    () => Object.fromEntries(PRICE_FIELDS.map((f) => [f.key, String(settings[f.key])])) as Record<PriceFields, string>,
  );
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveClaudePricesAction({
        claude_model: model,
        claude_price_in_usd_per_mtok: Number(prices.claude_price_in_usd_per_mtok),
        claude_price_out_usd_per_mtok: Number(prices.claude_price_out_usd_per_mtok),
        claude_search_usd_per_1000: Number(prices.claude_search_usd_per_1000),
      });
      if (r.ok) toast("Claude prices saved.");
      else setError({ field: r.field, text: r.error });
    });
  return (
    <Card>
      <CardTitle>Claude model and prices</CardTitle>
      <CardHint>Research and Fact check use this model; costs are worked out from these prices.</CardHint>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <TextField label="Claude model" hint="For example claude-sonnet-5-5 ($2 in, $10 out per million tokens). It is checked with Claude when you save." value={model} onChange={(e) => setModel(e.target.value)} error={error?.field === "claude_model" ? error.text : null} />
        {PRICE_FIELDS.map((f) => (
          <TextField
            key={f.key}
            label={f.label}
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={prices[f.key]}
            onChange={(e) => setPrices((v) => ({ ...v, [f.key]: e.target.value }))}
            error={error?.field === f.key ? error.text : null}
          />
        ))}
        {error && !error.field ? <p className="text-sm text-accent">{error.text}</p> : null}
        <Button type="submit" loading={pending}>
          Save Claude prices
        </Button>
      </form>
    </Card>
  );
}

type AiFields = "ai_clips_per_video" | "ai_clip_attempts_per_video" | "runpod_image_endpoint" | "runpod_t2v_endpoint" | "runpod_i2v_endpoint";

const AI_FIELDS: { key: AiFields; label: string; hint: string; number?: boolean }[] = [
  { key: "ai_clips_per_video", label: "AI clips per video", hint: "Clips used in one video's scenes (0 to 5). Default 1.", number: true },
  { key: "ai_clip_attempts_per_video", label: "Paid attempts per video for clips", hint: "Each Make again is paid. Default 3.", number: true },
  { key: "runpod_image_endpoint", label: "Picture model (RunPod endpoint)", hint: "Default black-forest-labs-flux-1-schnell (1344×768)." },
  { key: "runpod_t2v_endpoint", label: "Clip model — from words", hint: "Default wan-2-2-t2v-720." },
  { key: "runpod_i2v_endpoint", label: "Clip model — from a start picture", hint: "Default wan-2-2-i2v-720." },
];

/** AI pictures and clips (Phase 11): the per-video clip limits and the RunPod model names (change them if RunPod renames). */
function AiSettingsCard({ settings }: { settings: StudioSettings }) {
  const toast = useToast();
  const [values, setValues] = useState<Record<AiFields, string>>(() => Object.fromEntries(AI_FIELDS.map((f) => [f.key, String(settings[f.key])])) as Record<AiFields, string>);
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveAiSettingsAction({
        ai_clips_per_video: Number(values.ai_clips_per_video),
        ai_clip_attempts_per_video: Number(values.ai_clip_attempts_per_video),
        runpod_image_endpoint: values.runpod_image_endpoint.trim(),
        runpod_t2v_endpoint: values.runpod_t2v_endpoint.trim(),
        runpod_i2v_endpoint: values.runpod_i2v_endpoint.trim(),
      });
      if (r.ok) toast("AI settings saved.");
      else setError({ field: r.field, text: r.error });
    });
  return (
    <Card data-testid="ai-settings">
      <CardTitle>AI pictures and clips</CardTitle>
      <CardHint>Pictures and clips are paid per use on RunPod and count against the monthly cap.</CardHint>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {AI_FIELDS.map((f) => (
          <TextField
            key={f.key}
            label={f.label}
            hint={f.hint}
            type={f.number ? "number" : "text"}
            inputMode={f.number ? "numeric" : undefined}
            min={f.number ? 0 : undefined}
            step={f.number ? "1" : undefined}
            value={values[f.key]}
            onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
            error={error?.field === f.key ? error.text : null}
          />
        ))}
        {error && !error.field ? <p className="text-sm text-accent">{error.text}</p> : null}
        <Button type="submit" loading={pending}>
          Save AI settings
        </Button>
      </form>
    </Card>
  );
}

/** G3: Gemini looks at each photo before "Find photos for all" picks it. Uses the Google Cloud key (Settings → Keys). */
function GeminiCard({ settings }: { settings: StudioSettings }) {
  const toast = useToast();
  const [on, setOn] = useState(settings.gemini_photo_check);
  const [model, setModel] = useState(settings.gemini_model);
  const [pin, setPin] = useState(String(settings.gemini_price_in_usd_per_mtok));
  const [pout, setPout] = useState(String(settings.gemini_price_out_usd_per_mtok));
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveGeminiAction({ gemini_photo_check: on, gemini_model: model.trim(), gemini_price_in_usd_per_mtok: Number(pin), gemini_price_out_usd_per_mtok: Number(pout) });
      if (r.ok) toast(r.message ?? "Saved.");
      else setError({ field: r.field, text: r.error });
    });
  return (
    <Card data-testid="gemini-settings">
      <CardTitle>Gemini photo check</CardTitle>
      <CardHint>
        Before “Find photos for all” picks a photo, Gemini looks at it: is it the right product, is a real person in it, is there a watermark? Uses the Google Cloud key, is paid per look and counts against the monthly cap.
      </CardHint>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" role="switch" className="h-5 w-5 accent-indigo-600" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="gemini-switch" />
          Check photos with Gemini before they are auto-picked
        </label>
        <TextField label="Gemini model" hint="Default gemini-2.5-flash. Change it if Google renames the model." value={model} onChange={(e) => setModel(e.target.value)} error={error?.field === "gemini_model" ? error.text : null} />
        <TextField label="Input price ($ per million tokens)" type="number" inputMode="decimal" min={0} step="0.01" value={pin} onChange={(e) => setPin(e.target.value)} error={error?.field === "gemini_price_in_usd_per_mtok" ? error.text : null} />
        <TextField label="Output price ($ per million tokens)" type="number" inputMode="decimal" min={0} step="0.01" value={pout} onChange={(e) => setPout(e.target.value)} error={error?.field === "gemini_price_out_usd_per_mtok" ? error.text : null} />
        {error && !error.field ? <p className="text-sm text-accent">{error.text}</p> : null}
        <Button type="submit" loading={pending}>
          Save Gemini settings
        </Button>
      </form>
    </Card>
  );
}
