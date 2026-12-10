import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";

export const MIGRATIONS_DIR = path.resolve(__dirname, "../../../supabase/migrations");

export function migrationSql(name = "20261209000100_studio_foundation.sql"): string {
  return readFileSync(path.join(MIGRATIONS_DIR, name), "utf8");
}

/** A throwaway Postgres with just enough of Supabase (roles + storage.buckets) to run our migration. */
export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    end $$;
    create schema if not exists storage;
    create table if not exists storage.buckets (id text primary key, name text not null, public boolean default false);
    insert into storage.buckets (id, name, public) values ('golden-pharma-files', 'golden-pharma-files', false);
  `);
  await db.exec(migrationSql());
  return db;
}
