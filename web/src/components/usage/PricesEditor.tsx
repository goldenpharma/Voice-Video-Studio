"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button, inputClass, useToast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { savePriceAction } from "@/app/(app)/usage/actions";

export type PriceItem = {
  key: string;
  label: string;
  unit_label: string;
  price_usd: number | null;
  price_inr: number | null;
  free_units_per_month: number;
  meter: "paid" | "claude" | "modal";
  updated_at: string;
  updated_by_name: string | null;
};

function changedLine(p: PriceItem): string {
  const ok = p.updated_at && !Number.isNaN(new Date(p.updated_at).getTime());
  if (!ok) return "";
  return p.updated_by_name ? ` · Last changed by ${p.updated_by_name} on ${formatDate(p.updated_at)}` : ` · Last changed on ${formatDate(p.updated_at)}`;
}

function PriceRow({ p }: { p: PriceItem }) {
  const toast = useToast();
  const [currency, setCurrency] = useState<"usd" | "inr">(p.price_inr !== null && p.price_usd === null ? "inr" : "usd");
  const [amount, setAmount] = useState(String((currency === "inr" ? p.price_inr : p.price_usd) ?? 0));
  const [free, setFree] = useState(String(p.free_units_per_month));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const value = Number(amount);
      const freeUnits = Number(free);
      if (!Number.isFinite(value) || value < 0 || !Number.isFinite(freeUnits) || freeUnits < 0) {
        setError("Use numbers of 0 or more.");
        return;
      }
      const r = await savePriceAction({ key: p.key, price_usd: currency === "usd" ? value : null, price_inr: currency === "inr" ? value : null, free_units_per_month: freeUnits });
      if (r.ok) {
        setError(null);
        toast(r.message ?? "Saved.");
      } else setError(r.error);
    });
  return (
    <li className="py-3" data-testid="price-row">
      <p className="font-medium">{p.label}</p>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Per {p.unit_label}
        {p.meter === "modal" ? " · worker free credit" : p.meter === "claude" ? " · Claude credit" : " · paid services"}
        {changedLine(p)}
      </p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[8rem_1fr_1fr_auto] sm:items-end">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Currency</span>
          <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value as "usd" | "inr")} aria-label={`Currency for ${p.label}`}>
            <option value="usd">$ (dollars)</option>
            <option value="inr">₹ (rupees)</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Price per {p.unit_label}</span>
          <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={`Price for ${p.label}`} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Free {p.unit_label}s a month</span>
          <input className={inputClass} inputMode="numeric" value={free} onChange={(e) => setFree(e.target.value)} aria-label={`Free units for ${p.label}`} />
        </label>
        <Button variant="secondary" onClick={save} loading={pending}>
          Save
        </Button>
      </div>
      {error ? <p className="mt-1 text-sm text-accent">{error}</p> : null}
    </li>
  );
}

/** Owner only: the price table as editable rows. New prices are used for every cost worked out from then on. */
export function PricesEditor({ prices, usdRate }: { prices: PriceItem[]; usdRate: number }) {
  return (
    <details className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900" data-testid="prices">
      <summary className="flex min-h-11 cursor-pointer items-center font-heading text-xl">Prices</summary>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        Dollar prices are turned into rupees at ₹{usdRate} per $ —{" "}
        <Link href="/settings?tab=budget" className="underline underline-offset-2">
          change it in Settings
        </Link>
        . Claude&rsquo;s prices are in Settings → Budget.
      </p>
      <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {prices.map((p) => (
          <PriceRow key={p.key} p={p} />
        ))}
      </ul>
    </details>
  );
}
