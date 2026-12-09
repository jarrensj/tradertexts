-- Per-person settings, chosen on /settings. Someone without a row has every
-- default; their row is made the first time they change a setting. Each
-- setting is a column with a default, so a new one is a new column.
create table public.user_settings (
  -- Whose settings: an E.164 phone number or an iMessage email, lowercase
  -- so a lookup matches however the handle was written, as in opt_outs.
  handle text primary key check (handle <> '' and handle = lower(handle)),
  -- Whether texting a watchlist's name also shows how much each item moved
  -- since the person last checked that list. Off unless they turn it on.
  show_watchlist_moves boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Only the server (secret key, service_role) touches this table. Grant
-- exactly what the app does: read a person's settings, and save them (an
-- upsert, which inserts or updates). Nothing deletes a row. Everything else
-- is revoked first, so the API roles get only that whatever the project's
-- default privileges; anon and authenticated get nothing, and RLS stays on
-- with no policies.
alter table public.user_settings enable row level security;
revoke all on table public.user_settings from anon, authenticated, service_role;
grant select, insert, update on table public.user_settings to service_role;
