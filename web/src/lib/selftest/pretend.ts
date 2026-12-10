import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Self-test pretend mode (Phase 17). While the Self-test runner works on a test video with "Use pretend services"
 * on, every job it starts for that video is sent with `pretend: true`: the worker swaps voices, Claude, AI pictures
 * and music for its free mocks for that job only. No money is reserved and no key is sent. Only projects marked as
 * tests can be run this way — `startJob` checks that on the database before it trusts the scope.
 */
export type PretendScope = { projectId: string; heardText?: string };

const store = new AsyncLocalStorage<PretendScope>();

export function inPretend<T>(scope: PretendScope, fn: () => Promise<T>): Promise<T> {
  return store.run(scope, fn);
}

/** The scope when the code runs inside a pretend Self-test step (any project). */
export function pretendScope(): PretendScope | null {
  return store.getStore() ?? null;
}

/** The scope when it covers this project. */
export function pretendFor(projectId: string | null | undefined): PretendScope | null {
  const s = store.getStore();
  return s && projectId && s.projectId === projectId ? s : null;
}
