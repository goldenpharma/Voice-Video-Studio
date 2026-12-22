/**
 * Small in-memory stand-in for the studio service client (`studioDb()`), enough for server-action tests.
 * Supports select / insert / update / upsert / delete with eq, neq, is, in, ilike, order, limit, maybeSingle, single.
 */
type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string } | null };

function likeToRegex(pattern: string): RegExp {
  let src = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "\\" && i + 1 < pattern.length) src += pattern[++i]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (c === "%") src += ".*";
    else if (c === "_") src += ".";
    else src += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${src}$`, "is");
}

/** Insert times that never tie (rows made in the same millisecond keep their order, as now() does in Postgres). */
let lastStamp = 0;
function stamp(): string {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}

class Query implements PromiseLike<Result> {
  private filters: ((r: Row) => boolean)[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private max: number | null = null;
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: Row[] = [];
  private patch: Row = {};
  private conflict: string[] = [];
  private one: "single" | "maybe" | null = null;
  private returning = false;

  constructor(
    private db: FakeDb,
    private table: string,
  ) {}

  select() {
    if (this.op !== "select") this.returning = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = "insert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row | Row[], opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.conflict = (opts?.onConflict ?? "id").split(",").map((s) => s.trim());
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.patch = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v);
    return this;
  }
  neq(col: string, v: unknown) {
    this.filters.push((r) => r[col] !== v);
    return this;
  }
  is(col: string, v: null) {
    this.filters.push((r) => (r[col] ?? null) === v);
    return this;
  }
  not(col: string, _op: "is", v: null) {
    this.filters.push((r) => (r[col] ?? null) !== v);
    return this;
  }
  gte(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) >= v);
    return this;
  }
  lt(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) < v);
    return this;
  }
  gt(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) > v);
    return this;
  }
  lte(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) <= v);
    return this;
  }
  /** PostgREST `or` with the simple forms the app uses: `col.is.null`, `col.eq.X`, `col.lt."X"`, `col.gt."X"`. */
  or(expr: string) {
    const parts = expr.split(/,(?=[a-z_]+\.)/).map((p) => {
      const m = /^([a-z_]+)\.(is|eq|lt|gt|lte|gte)\.(.*)$/.exec(p.trim());
      if (!m) throw new Error(`fake or(): ${p}`);
      const [, col, op, rawV] = m as unknown as [string, string, string, string];
      const v = rawV.replace(/^"|"$/g, "");
      return (r: Row) => {
        const x = r[col] ?? null;
        if (op === "is") return v === "null" ? x === null : String(x) === v;
        if (x === null) return false;
        if (op === "eq") return String(x) === v;
        if (op === "lt") return String(x) < v;
        if (op === "gt") return String(x) > v;
        if (op === "lte") return String(x) <= v;
        return String(x) >= v;
      };
    });
    this.filters.push((r) => parts.some((f) => f(r)));
    return this;
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]));
    return this;
  }
  ilike(col: string, pattern: string) {
    const re = likeToRegex(pattern);
    this.filters.push((r) => re.test(String(r[col] ?? "")));
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, asc: opts?.ascending ?? true });
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  maybeSingle() {
    this.one = "maybe";
    return this;
  }
  single() {
    this.one = "single";
    return this;
  }

  private run(): Result {
    if (this.db.failOn?.(this.table, this.op)) return { data: null, error: { message: "fail" } };
    const rows = this.db.rows(this.table);
    const match = (r: Row) => this.filters.every((f) => f(r));
    let out: Row[] = [];
    if (this.op === "select") {
      out = rows.filter(match);
      for (const o of [...this.orders].reverse()) {
        out.sort((a, b) => {
          const x = a[o.col] as string | number;
          const y = b[o.col] as string | number;
          return (x < y ? -1 : x > y ? 1 : 0) * (o.asc ? 1 : -1);
        });
      }
      if (this.max !== null) out = out.slice(0, this.max);
    } else if (this.op === "insert") {
      for (const p of this.payload) {
        const row = { id: crypto.randomUUID(), created_at: stamp(), ...p };
        rows.push(row);
        out.push(row);
      }
    } else if (this.op === "upsert") {
      for (const p of this.payload) {
        const existing = rows.find((r) => this.conflict.every((c) => r[c] === p[c]));
        if (existing) {
          Object.assign(existing, p);
          out.push(existing);
        } else {
          const row = { id: crypto.randomUUID(), created_at: stamp(), ...p };
          rows.push(row);
          out.push(row);
        }
      }
    } else if (this.op === "update") {
      for (const r of rows.filter(match)) {
        Object.assign(r, this.patch);
        out.push(r);
      }
    } else {
      const keep = rows.filter((r) => !match(r));
      out = rows.filter(match);
      rows.length = 0;
      rows.push(...keep);
    }
    const copy = out.map((r) => structuredClone(r));
    if (this.one) {
      if (copy.length === 0) return this.one === "single" ? { data: null, error: { message: "no rows" } } : { data: null, error: null };
      return { data: copy[0], error: null };
    }
    return { data: this.op === "select" || this.returning ? copy : null, error: null };
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(ok, bad);
  }
}

export class FakeDb {
  tables: Record<string, Row[]> = {};
  rpcCalls: { fn: string; args?: Record<string, unknown> }[] = [];
  rpcHandlers: Record<string, (args: Record<string, unknown>) => unknown> = {};
  failOn?: (table: string, op: string) => boolean;
  storage = {
    uploads: [] as string[],
    objects: new Set<string>(),
    removed: [] as string[],
  };

  rows(table: string): Row[] {
    return (this.tables[table] ??= []);
  }
  from(table: string) {
    return new Query(this, table);
  }
  async rpc(fn: string, args?: Record<string, unknown>) {
    this.rpcCalls.push({ fn, args });
    const h = this.rpcHandlers[fn];
    try {
      return { data: h ? h(args ?? {}) : null, error: null };
    } catch (e) {
      // A handler that throws stands in for a database error (e.g. reserve_spend's cap_reached).
      return { data: null, error: { message: (e as Error).message } };
    }
  }
  bucket() {
    return {
      createSignedUploadUrl: async (path: string) => {
        this.storage.uploads.push(path);
        return { data: { token: "tok", signedUrl: `https://x.supabase.co/storage/v1/object/upload/sign/studio-media/${path}?token=tok`, path }, error: null };
      },
      list: async (folder: string, opts?: { search?: string }) => ({
        data: [...this.storage.objects]
          .filter((p) => p.startsWith(`${folder}/`) && (!opts?.search || p.endsWith(opts.search)))
          .map((p) => ({ name: p.slice(folder.length + 1), metadata: { size: 1000, mimetype: "audio/mpeg" } })),
        error: null,
      }),
      createSignedUrl: async (path: string, _secs?: number, opts?: { download?: string | boolean }) => ({
        data: { signedUrl: `https://signed/${path}${opts?.download ? `?download=${encodeURIComponent(String(opts.download))}` : ""}` },
        error: null,
      }),
      remove: async (paths: string[]) => {
        for (const p of paths) this.storage.objects.delete(p);
        this.storage.removed.push(...paths);
        return { data: paths.map((name) => ({ name })), error: null };
      },
    };
  }
}
