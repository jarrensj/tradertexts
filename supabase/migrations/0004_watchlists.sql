-- Named watchlists people make by text ("watchlist tech btc eth"). Texting
-- a list's name replies with the price of everything in it.
create table public.watchlists (
  id bigint generated always as identity primary key,
  -- Whose list: an E.164 phone number or an iMessage email, the same handle
  -- price_alerts keeps.
  handle text not null,
  -- What the person texts to see the list: one word of letters, digits, -
  -- or _, stored lowercase.
  name text not null check (name ~ '^[a-z0-9_-]{1,20}$'),
  -- The items as typed (token addresses as they were, anything else as a
  -- lowercase word), resolved again each time the list is shown. At most
  -- 10: each token costs a CoinMarketCap credit when it's shown.
  items text[] not null check (cardinality(items) between 1 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Saving a name the person already has replaces that list. The index
  -- behind this also serves looking a list up by name and listing a
  -- person's lists.
  unique (handle, name)
);

-- Only the server (secret key, service_role) touches this table. This
-- project doesn't grant new tables to API roles, so grant exactly what the
-- app does: read lists (to show, list and cap them), save them (an upsert,
-- which inserts or updates), and delete them.
alter table public.watchlists enable row level security;
grant select, insert, update, delete on table public.watchlists to service_role;
