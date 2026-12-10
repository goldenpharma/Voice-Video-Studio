"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Download } from "lucide-react";
import { Button, inputClass, useToast } from "@/components/ui";
import { activityCsvAction } from "@/app/(app)/usage/actions";

type Option = { key: string; label: string };

/** Pushes one search value (month or a filter) and keeps the rest. */
function useSetParam() {
  const router = useRouter();
  const params = useSearchParams();
  return (name: string, value: string) => {
    const next = new URLSearchParams(params?.toString() ?? "");
    if (value) next.set(name, value);
    else next.delete(name);
    if (name === "month") for (const k of ["meter", "service", "project", "person"]) next.delete(k);
    router.push(`/usage${next.size ? `?${next.toString()}` : ""}`);
  };
}

export function MonthPicker({ months, value }: { months: Option[]; value: string }) {
  const set = useSetParam();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-zinc-500 dark:text-zinc-400">Month</span>
      <select className={`${inputClass} w-48`} value={value} onChange={(e) => set("month", e.target.value)} data-testid="usage-month">
        {months.map((m) => (
          <option key={m.key} value={m.key}>
            {m.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ActivityFilters({
  options,
  value,
}: {
  options: { services: Option[]; projects: Option[]; people: Option[] };
  value: { meter?: string; service?: string; project?: string; person?: string };
}) {
  const set = useSetParam();
  const meters: Option[] = [
    { key: "paid", label: "Paid services" },
    { key: "claude", label: "Claude credit" },
  ];
  const box = (name: "meter" | "service" | "project" | "person", label: string, list: Option[]) => (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
      {label}
      <select className={inputClass} value={value[name] ?? ""} onChange={(e) => set(name, e.target.value)}>
        <option value="">All</option>
        {list.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="activity-filters">
      {box("meter", "Meter", meters)}
      {box("service", "Service", options.services)}
      {box("project", "Video", options.projects)}
      {box("person", "Person", options.people)}
    </div>
  );
}

export function DownloadCsv({ month, filter }: { month: string; filter: { meter?: string; service?: string; project?: string; person?: string } }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const r = await activityCsvAction({ month, ...filter });
    setBusy(false);
    if (!r.ok || !r.data) {
      toast(r.ok ? "Could not make the file. Try again." : r.error, "error");
      return;
    }
    const blob = new Blob([r.data.csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = r.data.name;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <Button variant="secondary" onClick={go} loading={busy} data-testid="download-csv">
      <Download className="h-4 w-4" aria-hidden />
      Download CSV
    </Button>
  );
}
