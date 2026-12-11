"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, X } from "lucide-react";
import { cn } from "./cn";

type Toast = { id: number; text: string; tone: "ok" | "error" };
const ToastContext = createContext<(text: string, tone?: "ok" | "error") => void>(() => {});
/** How far (px) a sticky action bar at the bottom of a phone screen lifts the toasts, so they never cover it. */
const LiftContext = createContext<(px: number) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lift, setLift] = useState(0);
  const close = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  // Errors stay until they are closed (11/12/2026: "Finish or skip Fact check first" was gone before it could be
  // read). Good news fades after 4 seconds. The same error shown again is not stacked twice.
  const show = useCallback(
    (text: string, tone: "ok" | "error" = "ok") => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t.filter((x) => !(x.tone === "error" && x.text === text)), { id, text, tone }].slice(-4));
      if (tone === "ok") setTimeout(() => close(id), 4000);
    },
    [close],
  );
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
            {t.tone === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />}
            <span role={t.tone === "error" ? "alert" : undefined}>{t.text}</span>
            {t.tone === "error" ? (
              <button type="button" onClick={() => close(t.id)} aria-label="Close this message" className="-my-2 -mr-2 ml-1 grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-white/15">
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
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
