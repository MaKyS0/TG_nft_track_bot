/**
 * Schema migrations, applied in order by migrate(). Everything lives in schema "app", which Supabase
 * does not expose through its public REST API; API roles get no grants and RLS is on as a second fence
 * (the app connects as the table owner, which bypasses RLS).
 */
export const MIGRATIONS: { id: number; sql: string }[] = [
  {
    id: 1,
    sql: `
create table app.kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- The logo and app icons.
create table app.assets (
  name text primary key,
  mime text not null,
  data bytea not null,
  updated_at timestamptz not null default now()
);

-- Dish photos uploaded in the cabinet, served as /api/img/<id>. Never changed once stored.
create table app.images (
  id serial primary key,
  mime text not null,
  data bytea not null,
  created_at timestamptz not null default now()
);

create table app.admins (
  id serial primary key,
  email text not null unique,
  password_hash text not null,
  -- Two-step sign-in: the confirmed secret, one waiting for its first code, the last step used.
  totp_secret text,
  totp_pending text,
  totp_last_step bigint,
  -- The showroom's demo account (see showroom.ts).
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table app.sessions (
  token_hash text primary key,
  admin_id int not null references app.admins(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create sequence app.order_number_seq start 1001;

create table app.orders (
  id serial primary key,
  number int not null unique default nextval('app.order_number_seq'),
  client_key uuid not null unique,
  -- SHA-256 of the customer's own status link token; the token itself is never stored.
  track_hash text not null unique,
  status text not null default 'new' check (status in ('new', 'cooking', 'delivering', 'ready', 'done', 'cancelled')),
  customer_name text not null,
  phone text not null,
  fulfilment text not null check (fulfilment in ('delivery', 'pickup')),
  zone text,
  address text not null default '',
  -- null: as soon as possible; otherwise Kazakhstan wall-clock time "YYYY-MM-DDTHH:MM".
  when_at text,
  payment text not null check (payment in ('cash', 'card', 'kaspi')),
  change_from int,
  paid boolean not null default false,
  comment text not null default '',
  lang text not null default 'ru',
  quote jsonb not null,
  total int not null,
  admin_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index orders_status_created on app.orders (status, created_at desc);
create index orders_created on app.orders (created_at desc);

create table app.push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  admin_id int references app.admins(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table app.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count int not null
);

do $$
declare t text;
begin
  foreach t in array array['kv', 'assets', 'images', 'admins', 'sessions', 'orders', 'push_subscriptions', 'rate_limits', 'schema_migrations'] loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema app from anon, authenticated';
    execute 'revoke all on all tables in schema app from anon, authenticated';
    execute 'revoke all on all sequences in schema app from anon, authenticated';
  end if;
end $$;
`,
  },
];
