import { describe, expect, it } from "vitest";
import { EVEN_ANSWER_MS, LOGIN_MESSAGES, evenAnswer } from "@/lib/login-messages";

function clock(start: number) {
  let t = start;
  const waits: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
    advance: (ms: number) => (t += ms),
    waits,
  };
}

describe("evenAnswer (no member hints from answer speed)", () => {
  it("a stranger turned away at once still waits the full time", async () => {
    const c = clock(1000);
    const r = await evenAnswer(1000, { error: LOGIN_MESSAGES.wrong }, { now: c.now, sleep: c.sleep, random: () => 0 });
    expect(r).toEqual({ error: LOGIN_MESSAGES.wrong });
    expect(c.waits).toEqual([EVEN_ANSWER_MS]);
  });

  it("a member whose password check took 700 ms waits only the rest, so both answer at the same time", async () => {
    const c = clock(1000);
    c.advance(700);
    await evenAnswer(1000, { error: LOGIN_MESSAGES.wrong }, { now: c.now, sleep: c.sleep, random: () => 0 });
    expect(c.waits).toEqual([EVEN_ANSWER_MS - 700]);
    expect(c.now() - 1000).toBe(EVEN_ANSWER_MS);
  });

  it("adds random jitter and never waits when the time has already passed", async () => {
    const c = clock(0);
    await evenAnswer(0, 1, { now: c.now, sleep: c.sleep, random: () => 0.5, minMs: 100, jitterMs: 40 });
    expect(c.waits).toEqual([120]);
    const late = clock(0);
    late.advance(5000);
    await evenAnswer(0, 1, { now: late.now, sleep: late.sleep, random: () => 0.99 });
    expect(late.waits).toEqual([]);
  });
});
