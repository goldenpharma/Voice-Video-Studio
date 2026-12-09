import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";

const ALLOWED_SCHEMAS = new Set(["studio", "storage", "pg_catalog", "extensions"]);

describe("foundation migration", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await freshDb();
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it("runs a second time without error", async () => {
    await expect(db.exec(migrationSql())).resolves.toBeDefined();
    const owners = await db.query<{ n: number }>("select count(*)::int as n from studio.members where role = 'owner'");
    expect(owners.rows[0]?.n).toBe(1);
  });

  it("seeds the owner and settings", async () => {
    const m = await db.query<{ email: string; role: string }>("select email, role from studio.members");
    expect(m.rows).toEqual([{ email: "theofficialcomputerworld@gmail.com", role: "owner" }]);
    const s = await db.query<{ key: string; value: unknown }>("select key, value from studio.settings order by key");
    const map = Object.fromEntries(s.rows.map((r) => [r.key, r.value]));
    expect(map).toMatchObject({
      budget_cap_inr: 1000,
      budget_warn_percent: 80,
      usd_inr_rate: 95,
      claude_cap_usd: 100,
      ai_clips_per_video: 1,
      working_files_keep_hours: 24,
      audit_approved: false,
      confirm_cost_over_inr: 50,
    });
  });

  it("creates only the studio-media bucket and leaves other buckets alone", async () => {
    const b = await db.query<{ id: string; public: boolean }>("select id, public from storage.buckets order by id");
    expect(b.rows).toEqual([
      { id: "golden-pharma-files", public: false },
      { id: "studio-media", public: false },
    ]);
  });

  it("turns RLS on for every studio table", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'studio' and c.relkind = 'r'`,
    );
    expect(r.rows.length).toBe(7);
    for (const row of r.rows) expect(row.relrowsecurity).toBe(true);
  });

  it("names no schema other than the allowed ones", () => {
    const sql = migrationSql()
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/'[^']*'/g, "''");
    const refs = [...sql.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1]!.toLowerCase());
    const bad = refs.filter((s) => !ALLOWED_SCHEMAS.has(s) && !["l"].includes(s));
    expect(bad).toEqual([]);
  });

  it("month_spend sums reserved + final in the current IST month only", async () => {
    await db.exec(`
      insert into studio.cost_ledger (meter, provider, action, amount_inr, status) values
        ('paid','x','a',100,'reserved'),('paid','x','a',50,'final'),('paid','x','a',999,'released'),
        ('claude','x','a',7,'final');
      insert into studio.cost_ledger (meter, provider, action, amount_inr, status, created_at)
        values ('paid','x','a',500,'final', now() - interval '40 days');
    `);
    const r = await db.query<{ s: string }>("select studio.month_spend('paid') as s");
    expect(Number(r.rows[0]?.s)).toBe(150);
    await db.exec("delete from studio.cost_ledger");
  });
});
