-- Web logins. Someone types their phone number on /login and is shown a
-- 6-digit code; texting that code to the app's number from that phone number
-- proves it's theirs. Nothing is texted to them. Each row is one code shown
-- in one browser for one number: the webhook marks it texted in when the
-- code arrives from that number, then that browser (and only that one)
-- trades it for a session cookie, once. A number has one live code at a
-- time: asking for a new one drops the old one, unless it's already been
-- texted in.
create table public.login_challenges (
  id bigint generated always as identity primary key,
  -- SHA-256 (hex) of the random token in the browser's httpOnly cookie. The
  -- token itself is never stored, so this table alone can't claim a login.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- The number typed on /login, in E.164 (the form texts arrive from). Only
  -- a text from this number can use the code, and logging in with it logs
  -- in as this number.
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  -- The code the page shows. It isn't a secret: it's on screen and travels
  -- in a text. What logs someone in is texting it from `phone` AND holding
  -- the token.
  code text not null check (code ~ '^[0-9]{6}$'),
  -- When the code was asked for. The number's next code can be asked for
  -- 30 seconds later.
  created_at timestamptz not null default now(),
  -- When the code stops being accepted by text.
  expires_at timestamptz not null,
  -- When the code was texted in from `phone`.
  verified_at timestamptz,
  -- When the browser traded it for a session. Set once.
  used_at timestamptz,
  -- When the code stopped working before it was texted in: a newer code was
  -- asked for its number, or its browser went back to use a different
  -- number. The row stays until it's cleaned up, so the number's cooldown
  -- and the cap on codes across everyone still count it.
  dropped_at timestamptz,
  check (expires_at > created_at),
  check (used_at is null or verified_at is not null),
  -- A code is texted in or dropped, never both.
  check (dropped_at is null or verified_at is null)
);

-- A texted code must name one challenge: codes are unique until used.
-- Expired and dropped rows keep their code until they're cleaned up, so a
-- new code never matches a stale one.
create unique index login_challenges_open_code_idx on public.login_challenges (code)
  where used_at is null;

-- One live code per number: a number has at most one challenge that hasn't
-- been texted in or dropped (an expired one counts until it's dropped).
-- open_login_challenge drops the old one before adding the new one, so in
-- normal use this never fires; it's the backstop that keeps a number from
-- having two live codes whatever writes to the table. Texted-in challenges
-- aren't covered, so a new code never cancels a login waiting for its
-- browser to pick it up.
create unique index login_challenges_live_phone_idx on public.login_challenges (phone)
  where verified_at is null and dropped_at is null;

-- Cleaning up old challenges, and counting the open ones for the cap.
create index login_challenges_expires_at_idx on public.login_challenges (expires_at);

-- A number's latest code, for its cooldown.
create index login_challenges_phone_created_at_idx on public.login_challenges (phone, created_at);

-- Only the server (secret key, service_role) touches this table. The API
-- roles are refused outright as well as by RLS. Grant exactly what the app
-- does: create challenges, look them up, mark them texted in, used or
-- dropped, and delete old ones.
alter table public.login_challenges enable row level security;
revoke all on table public.login_challenges from anon, authenticated;
grant select, insert, update, delete on table public.login_challenges to service_role;

-- Opens a challenge for `p_phone` and returns null; or, if the number's last
-- code was asked for under `p_cooldown_ms` ago, opens nothing and returns
-- when that was, so the app can say how long to wait. Opening drops the
-- number's codes that haven't been texted in, so only the newest one works.
-- A code already texted in is left alone for its browser to pick up.
--
-- Calls for the same number take turns (a transaction-scoped advisory lock
-- on the number), so two requests at once can't both get past the cooldown:
-- the second sees the first's code and gets the wait. The unique index on
-- live codes backs this up. If the code is already taken by another open
-- challenge, the insert raises 23505, nothing changes, and the app retries
-- with another code. Times come from the app, like the rest of this table's.
create function public.open_login_challenge(
  p_token_hash text,
  p_phone text,
  p_code text,
  p_now timestamptz,
  p_expires_at timestamptz,
  p_cooldown_ms integer
) returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  last_asked timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('login_challenges:' || p_phone, 0));

  select max(created_at) into last_asked
    from public.login_challenges
    where phone = p_phone;
  if last_asked > p_now - p_cooldown_ms * interval '1 millisecond' then
    return last_asked;
  end if;

  update public.login_challenges
    set dropped_at = p_now
    where phone = p_phone and verified_at is null and dropped_at is null;

  insert into public.login_challenges (token_hash, phone, code, created_at, expires_at)
    values (p_token_hash, p_phone, p_code, p_now, p_expires_at);
  return null;
end;
$$;

-- Postgres lets everyone execute a new function, and Supabase may grant it
-- to the API roles too. Only the server calls this one. It runs with the
-- caller's own rights (security invoker), so it can't do anything the
-- caller couldn't do to the table directly.
revoke all on function public.open_login_challenge(text, text, text, timestamptz, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.open_login_challenge(text, text, text, timestamptz, timestamptz, integer)
  to service_role;
