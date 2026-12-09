-- Groups: friends who share price alerts by text without seeing each
-- other's phone numbers. People are added by username (profiles), the app
-- texts each member one-to-one, and pages and texts only ever name members
-- by username. Each group has one owner, then admins, then members.
create table public.groups (
  id bigint generated always as identity primary key,
  -- The group's name, as texts and pages show it ("degens") and as people
  -- text it ("join degens"): one word of letters, digits, - or _, stored
  -- lowercase, unique across all groups. The app also refuses coins,
  -- tickers and command words, which change with the code, so they're
  -- checked there, not here.
  slug text not null unique
    constraint groups_slug_format check (slug ~ '^[a-z0-9_-]{1,20}$'),
  -- Who made the group and owns it: the handle a login session holds
  -- (E.164, the same form profiles keeps). It never changes: nothing is
  -- granted UPDATE on this table.
  owner_handle text not null check (owner_handle ~ '^\+[1-9][0-9]{7,14}$'),
  created_at timestamptz not null default now()
);

-- Counting the groups someone owns, for the cap.
create index groups_owner_handle_idx on public.groups (owner_handle);

-- Everyone a group has invited, who has asked to join, is in it, or was:
-- one row per group and person, updated as that changes. Rows for people
-- who left or were removed stay, so the app can tell who said no (and not
-- invite them again) and who was invited or turned down lately.
create table public.group_members (
  id bigint generated always as identity primary key,
  group_id bigint not null references public.groups (id) on delete cascade,
  -- The person: the handle a login session holds. Never shown to other
  -- members; pages and texts name people by their profiles' usernames.
  handle text not null check (handle ~ '^\+[1-9][0-9]{7,14}$'),
  -- owner: made the group (exactly one, below). admin: the owner made them
  -- one. Owners and admins invite, approve and remove members.
  role text not null default 'member'
    constraint group_members_role check (role in ('owner', 'admin', 'member')),
  -- invited: an owner or admin invited them and they haven't answered.
  -- requested: they asked to join and no owner or admin has answered.
  -- active: they're in the group and get its texts.
  -- left: they declined an invite, withdrew a request or left.
  -- removed: an owner or admin removed them, cancelled their invite or
  -- declined their request.
  status text not null
    constraint group_members_status check (
      status in ('invited', 'requested', 'active', 'left', 'removed')
    ),
  -- Who sent the latest invite, and when: invites name the inviter, and
  -- these drive the per-inviter daily cap and the gap between invite texts
  -- to one person. Kept after the invite is answered.
  invited_by text check (invited_by ~ '^\+[1-9][0-9]{7,14}$'),
  invited_at timestamptz,
  created_at timestamptz not null default now(),
  -- When status or role last changed.
  updated_at timestamptz not null default now(),
  unique (group_id, handle),
  -- Only people in the group hold a role above member, so the owner is
  -- always active.
  constraint group_members_role_active check (role = 'member' or status = 'active'),
  -- An open invite says who sent it, and when.
  constraint group_members_invite_sender check (
    status <> 'invited' or (invited_by is not null and invited_at is not null)
  )
);

-- One owner per group.
create unique index group_members_one_owner_idx on public.group_members (group_id)
  where role = 'owner';

-- Someone's groups, invites and requests, across groups. The unique
-- constraint's index serves lookups within one group.
create index group_members_handle_idx on public.group_members (handle);

-- Counting the invites someone sent in the last day, for the cap.
create index group_members_invited_by_idx on public.group_members (invited_by, invited_at)
  where invited_by is not null;

-- The owner is a member like everyone else, so listing members, checking
-- roles and texting the group read one table. A trigger adds the owner's
-- row in the same statement that creates the group, so a group can't exist
-- without its owner.
create function public.add_group_owner() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.group_members (group_id, handle, role, status)
  values (new.id, new.owner_handle, 'owner', 'active');
  return null;
end;
$$;

-- Only the trigger runs it.
revoke all on function public.add_group_owner() from public, anon, authenticated;

create trigger groups_add_owner
  after insert on public.groups
  for each row execute function public.add_group_owner();

-- Only the server (secret key, service_role) touches these tables. They tie
-- people's numbers to their groups, so the API roles are refused outright
-- as well as by RLS. Grant exactly what the app does: groups are created,
-- read and deleted (deleting one deletes its member rows through the
-- foreign key); member rows are created, read and updated, never deleted
-- on their own.
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
revoke all on table public.groups, public.group_members from anon, authenticated;
grant select, insert, delete on table public.groups to service_role;
grant select, insert, update on table public.group_members to service_role;
