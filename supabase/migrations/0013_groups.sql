-- Groups: friends who share price alerts by text without seeing each
-- other's phone numbers. Anyone with a username (profiles) can make one and
-- becomes its owner; pages only ever name people by username.
create table public.groups (
  id bigint generated always as identity primary key,
  -- The group's name, as pages show it ("degens") and as people will text
  -- it: one word of letters, digits, - or _, stored lowercase, unique across
  -- all groups. The app also refuses coins, tickers and command words,
  -- which change with the code, so they're checked there, not here.
  slug text not null unique
    constraint groups_slug_format check (slug ~ '^[a-z0-9_-]{1,20}$'),
  -- Who made the group and owns it: the handle a login session holds
  -- (E.164, the same form profiles keeps). It never changes: nothing is
  -- granted UPDATE on this table.
  owner_handle text not null check (owner_handle ~ '^\+[1-9][0-9]{7,14}$'),
  created_at timestamptz not null default now()
);

-- Someone's groups, and counting them for the cap.
create index groups_owner_handle_idx on public.groups (owner_handle);

-- Only the server (secret key, service_role) touches this table. It ties
-- people's numbers to their groups, so the API roles are refused outright
-- as well as by RLS. Grant exactly what the app does: groups are created,
-- read and deleted.
alter table public.groups enable row level security;
revoke all on table public.groups from anon, authenticated;
grant select, insert, delete on table public.groups to service_role;
