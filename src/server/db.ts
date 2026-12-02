import postgres from 'postgres';
import { MIGRATIONS } from './migrations';

export type Sql = postgres.Sql<Record<string, never>>;

/** A postgres.js pool. prepare:false keeps it compatible with transaction-mode poolers (Supabase). */
export function createSql(url: string, max = 5): Sql {
  return postgres(url, {
    max,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 15,
    onnotice: () => {},
    connection: { application_name: 'cleaning-pwa' },
  }) as unknown as Sql;
}

/** Applies pending migrations under an advisory lock, so parallel cold starts do not race. */
export async function migrate(sql: Sql): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727101)`;
    await tx.unsafe(
      'create schema if not exists app; create table if not exists app.schema_migrations (id int primary key, applied_at timestamptz not null default now())',
    );
    const done = new Set((await tx`select id from app.schema_migrations`).map((r) => r.id as number));
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await tx.unsafe(m.sql);
      await tx`insert into app.schema_migrations (id) values (${m.id})`;
    }
  });
}
