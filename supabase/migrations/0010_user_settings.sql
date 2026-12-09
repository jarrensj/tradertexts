-- Per-person settings, one row per sender. Set by text today
-- ("watchlist format dollars"); a web settings page can read and write the
-- same row later. Someone without a row has the defaults, so each setting
-- is a column with a default, and a new one is a new column.
create table public.user_settings (
  -- Whose settings: an E.164 phone number or an iMessage email, the same
  -- handle price_alerts and watchlists keep.
  handle text primary key,
  -- How watchlists show price changes: 'percent' (+2.3%), 'dollars'
  -- (+$2,050.12) or 'both' (+$2,050.12 (+2.3%)).
  change_format text not null default 'percent'
    check (change_format in ('percent', 'dollars', 'both')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Only the server (secret key, service_role) touches this table. This
-- project doesn't grant new tables to API roles, so grant exactly what the
-- app does: read a person's settings, and save them (an upsert, which
-- inserts or updates). Nothing deletes a row.
alter table public.user_settings enable row level security;
grant select, insert, update on table public.user_settings to service_role;
