/** Shape every server action returns to the browser. Never carries key values. */
export type ActionResult<T = undefined> = { ok: true; message?: string; data?: T } | { ok: false; error: string; field?: string };

export function fail(error: string, field?: string): { ok: false; error: string; field?: string } {
  return field ? { ok: false, error, field } : { ok: false, error };
}
