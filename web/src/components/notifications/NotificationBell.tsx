"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { usePoll } from "@/components/jobs/usePoll";
import { formatAgo } from "@/lib/format";

type Item = { id: string; kind: string; title: string; body: string; projectId: string | null; runId: string | null; read: boolean; createdAt: string };

function hrefFor(n: Item): string | null {
  if (n.runId) return `/auto/${n.runId}`;
  if (n.projectId) return `/projects/${n.projectId}`;
  return null;
}

/** Bell in the header: unread count, a list of the latest messages, and "Mark all read". Checks every 30 s while visible. */
export function NotificationBell() {
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/notifications", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { ok: boolean; items?: Item[]; unread?: number };
    if (data.ok) {
      setItems(data.items ?? []);
      setUnread(data.unread ?? 0);
    }
  }, []);
  useEffect(() => {
    void load().catch(() => null);
  }, [load]);
  usePoll(load, 30_000, true);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const markRead = async (id?: string) => {
    setItems((list) => list.map((n) => (id === undefined || n.id === id ? { ...n, read: true } : n)));
    setUnread((u) => (id === undefined ? 0 : Math.max(0, u - (items.find((n) => n.id === id && !n.read) ? 1 : 0))));
    await fetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(id ? { id } : {}) }).catch(() => null);
  };

  const label = unread ? `Messages, ${unread} new` : "Messages";
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        <Bell className="h-5 w-5" aria-hidden />
        {unread ? (
          <span className="absolute right-1 top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-medium text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Messages"
          className="fixed inset-x-2 top-14 z-40 max-h-[70vh] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-2 shadow-lg dark:border-zinc-800 dark:bg-zinc-900 sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 px-2 py-1">
            <p className="text-sm font-medium">Messages</p>
            {unread ? (
              <button type="button" onClick={() => void markRead()} className="min-h-11 rounded-lg px-2 text-sm text-indigo-600 hover:bg-zinc-100 dark:text-indigo-400 dark:hover:bg-zinc-800">
                Mark all read
              </button>
            ) : null}
          </div>
          {items.length === 0 ? (
            <p className="px-2 py-4 text-sm text-zinc-500 dark:text-zinc-400">No messages yet. You are told here when a video from a prompt stops or is ready.</p>
          ) : (
            <ul className="space-y-1">
              {items.map((n) => {
                const href = hrefFor(n);
                const inner = (
                  <>
                    <p className={cn("text-sm", !n.read && "font-medium")}>{n.title}</p>
                    {n.body ? <p className="mt-0.5 line-clamp-3 text-sm text-zinc-500 dark:text-zinc-400">{n.body}</p> : null}
                    <p className="mt-1 text-xs text-zinc-400">{formatAgo(n.createdAt)}</p>
                  </>
                );
                const cls = cn("block min-h-11 rounded-lg px-2 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800", !n.read && "bg-indigo-50 dark:bg-indigo-950/40");
                return (
                  <li key={n.id}>
                    {href ? (
                      <Link
                        href={href}
                        className={cls}
                        onClick={() => {
                          setOpen(false);
                          if (!n.read) void markRead(n.id);
                        }}
                      >
                        {inner}
                      </Link>
                    ) : (
                      <button type="button" className={cn(cls, "w-full text-left")} onClick={() => !n.read && void markRead(n.id)}>
                        {inner}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
