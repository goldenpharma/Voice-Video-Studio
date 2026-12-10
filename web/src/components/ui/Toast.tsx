"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import { cn } from "./cn";

type Toast = { id: number; text: string; tone: "ok" | "error" };
const ToastContext = createContext<(text: string, tone?: "ok" | "error") => void>(() => {});
/** How far (px) a sticky action bar at the bottom of a phone screen lifts the toasts, so they never cover it. */
const LiftContext = createContext<(px: number) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lift, setLift] = useState(0);
  const show = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      <LiftContext.Provider value={setLift}>{children}</LiftContext.Provider>
      <div
        aria-live="polite"
        data-testid="toast-stack"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4"
        style={lift ? { bottom: lift + 16 } : undefined}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex max-w-md items-center gap-2 rounded-xl px-4 py-3 text-sm shadow-lg",
              t.tone === "ok" ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-accent text-white",
            )}
          >
            {t.tone === "ok" ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <AlertTriangle className="h-4 w-4" aria-hidden />}
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/**
 * A sticky action bar at the bottom of the screen (e.g. "Make Shorts") calls this with its element: on a phone the
 * toasts then sit just above it instead of on top of its button. Desktop toasts stay where they are.
 */
export function useLiftToasts(el: HTMLElement | null) {
  const setLift = useContext(LiftContext);
  useEffect(() => {
    if (!el || typeof window === "undefined" || typeof ResizeObserver === "undefined") return;
    const phone = window.matchMedia("(max-width: 639px)");
    const update = () => setLift(phone.matches ? Math.ceil(el.getBoundingClientRect().height) : 0);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    phone.addEventListener("change", update);
    update();
    return () => {
      ro.disconnect();
      phone.removeEventListener("change", update);
      setLift(0);
    };
  }, [el, setLift]);
}
