"use client";

import { useRouter } from "next/navigation";
import { useId } from "react";
import { inputClass } from "@/components/ui";

/** Month picker (IST months, newest first); keeps the other filters in the address. */
export function MonthPicker({ months, value }: { months: { key: string; label: string }[]; value: string }) {
  const router = useRouter();
  const id = useId();
  return (
    <div className="w-full sm:w-56">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        Month
      </label>
      <select
        id={id}
        className={inputClass}
        value={value}
        onChange={(e) => {
          const p = new URLSearchParams(window.location.search);
          p.set("month", e.target.value);
          router.push(`/usage?${p.toString()}`);
        }}
      >
        {months.map((m) => (
          <option key={m.key} value={m.key}>
            {m.label}
          </option>
        ))}
      </select>
    </div>
  );
}
