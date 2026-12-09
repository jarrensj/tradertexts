-- Profiles: what other people will see of someone, set on the website
-- (/settings), one row per person. For now that's a username: friends will
-- add each other to groups by it, so nobody needs, or sees, anyone else's
-- phone number. Later profile fields become more columns here.
create table public.profiles (
  -- Whose profile: the handle a login session holds, which is the E.164
  -- number that texted the login code (the same form login_challenges
  -- keeps).
  handle text primary key check (handle ~ '^\+[1-9][0-9]{7,14}$'),
  -- 3 to 20 letters, digits or _, starting with a letter. Stored lowercase,
  -- so the unique constraint makes usernames unique whatever their case.
  -- The app checks all of this first with friendlier messages; these
  -- constraints are the backstop.
  username text not null unique
    constraint profiles_username_format check (username ~ '^[a-z][a-z0-9_]{2,19}$')
    -- At most 6 digits, so no username can hold a phone number.
    constraint profiles_username_digits check (
      char_length(regexp_replace(username, '[^0-9]', '', 'g')) <= 6
    )
    -- Nobody gets to pass as the app, its staff, or a whole group.
    constraint profiles_username_reserved check (
      strpos(replace(username, '_', ''), 'tradertexts') = 0
      and username <> all (array[
        'admin', 'administrator', 'mod', 'moderator', 'owner', 'root',
        'staff', 'sysadmin', 'system', 'team', 'official', 'support',
        'help', 'helpdesk', 'security', 'noreply',
        'all', 'everyone', 'here', 'group', 'groups', 'member', 'members',
        'account', 'alerts', 'api', 'gate', 'inbox', 'login', 'logout',
        'profile', 'settings', 'signup', 'username', 'watchlists',
        'msgbubbles', 'anonymous', 'bot', 'null', 'undefined'
      ])
    ),
  created_at timestamptz not null default now(),
  -- When the username was last set.
  updated_at timestamptz not null default now()
);

-- Only the server (secret key, service_role) touches this table. It ties
-- usernames to phone numbers, so the API roles are refused outright as well
-- as by RLS. Grant exactly what the app does: read a person's username and
-- save it (an upsert, which inserts or updates). Nothing deletes profiles
-- yet.
alter table public.profiles enable row level security;
revoke all on table public.profiles from anon, authenticated;
grant select, insert, update on table public.profiles to service_role;
