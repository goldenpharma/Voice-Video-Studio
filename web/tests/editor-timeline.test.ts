import { describe, expect, it } from "vitest";
import { inWindow, nearestCut, pxToZoom, sceneAt, timeText, visibleWindow, zoomToPx } from "@/components/editor/timeline-core";

// Phase 12 task 4 — the timeline only draws what is on screen (600 scenes stay smooth), zoom runs from "fit" to
// 1 s = 120 px, and a dragged cut only lands on a pause.

const scenes = Array.from({ length: 600 }, (_, k) => ({ id: `s${k}`, t0: k * 5, t1: k * 5 + 5 }));

describe("virtual strip", () => {
  it("draws only the scenes in the visible window of a 600-scene video", () => {
    const px = 24;
    const win = visibleWindow(30_000, 1000, px);
    const shown = inWindow(scenes, win.t0, win.t1, (s) => s.t0, (s) => s.t1);
    expect(shown.length).toBeLessThan(20);
    expect(shown[0]!.t1).toBeGreaterThanOrEqual(win.t0);
    expect(shown[shown.length - 1]!.t0).toBeLessThanOrEqual(win.t1);
    // Every scene on screen is included.
    const onScreen = scenes.filter((s) => s.t1 * px >= 30_000 && s.t0 * px <= 31_000);
    for (const s of onScreen) expect(shown).toContain(s);
  });

  it("is quick enough to run on every scroll frame", () => {
    const start = performance.now();
    for (let k = 0; k < 2000; k++) inWindow(scenes, k, k + 60, (s) => s.t0, (s) => s.t1);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe("zoom", () => {
  it("runs from fit to 120 px per second and back", () => {
    const fit = 900 / 600;
    expect(zoomToPx(0, fit)).toBeCloseTo(fit);
    expect(zoomToPx(100, fit)).toBeCloseTo(120);
    expect(pxToZoom(zoomToPx(37, fit), fit)).toBe(37);
  });
});

describe("cuts and time", () => {
  const pauses: [number, number][] = [
    [3.8, 4.1],
    [8.7, 9.1],
  ];
  it("a drag snaps to the nearest pause's cut point, or to nothing", () => {
    expect(nearestCut(8.5, pauses, 1)).toBe(8.98);
    expect(nearestCut(6.5, pauses, 1)).toBeNull();
  });
  it("finds the scene playing and writes the time", () => {
    expect(sceneAt(scenes, 12)!.id).toBe("s2");
    expect(sceneAt(scenes, 5000)!.id).toBe("s599");
    expect(timeText(74.3)).toBe("1:14");
    expect(timeText(74.34, true)).toBe("1:14.3");
  });
});
