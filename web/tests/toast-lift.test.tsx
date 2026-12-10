// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { ToastProvider, useLiftToasts } from "@/components/ui";

// Tidy-up item 10: on a phone the toasts sit above a sticky action bar (Make Shorts) instead of covering its button.

let phone = true;
let observed: (() => void) | null = null;
class RO {
  constructor(cb: () => void) {
    observed = cb;
  }
  observe() {}
  disconnect() {}
}

function Page({ bar }: { bar: boolean }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useLiftToasts(el);
  return bar ? <div ref={setEl} data-testid="bar" /> : null;
}

function setup(bar = true) {
  vi.stubGlobal("ResizeObserver", RO);
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: phone && q.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
  window.matchMedia = globalThis.matchMedia as typeof window.matchMedia;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 92 } as DOMRect);
  return render(
    <ToastProvider>
      <Page bar={bar} />
    </ToastProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  phone = true;
});

describe("toasts and a sticky bottom bar", () => {
  it("on a phone the toasts are lifted above the bar; when the bar goes they drop back", async () => {
    const r = setup();
    expect(screen.getByTestId("toast-stack").style.bottom).toBe("108px");
    r.rerender(
      <ToastProvider>
        <Page bar={false} />
      </ToastProvider>,
    );
    await act(async () => {});
    expect(screen.getByTestId("toast-stack").style.bottom).toBe("");
  });

  it("follows the bar's height when it wraps", async () => {
    setup();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 130 } as DOMRect);
    await act(async () => observed?.());
    expect(screen.getByTestId("toast-stack").style.bottom).toBe("146px");
  });

  it("on a wide screen the toasts stay where they are", () => {
    phone = false;
    setup();
    expect(screen.getByTestId("toast-stack").style.bottom).toBe("");
  });
});
