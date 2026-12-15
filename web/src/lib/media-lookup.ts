/**
 * Looks up media_files rows by path in small batches.
 *
 * One `.in("path", [...])` with hundreds of paths makes a request URL too long for the database
 * API; it then fails and, read as "no rows", made every photo of a big project look deleted.
 */
export const PATH_BATCH = 40;

type Fetch<T> = (paths: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>;

/** Runs `fetch` for each batch of unique paths and joins the rows. Throws if any batch fails. */
export async function rowsByPath<T>(paths: (string | null | undefined)[], fetch: Fetch<T>, batch = PATH_BATCH): Promise<T[]> {
  const list = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  const out: T[] = [];
  for (let i = 0; i < list.length; i += batch) {
    const { data, error } = await fetch(list.slice(i, i + batch));
    if (error) throw new Error("Could not read file records");
    out.push(...(data ?? []));
  }
  return out;
}
