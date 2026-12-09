-- Login codes belong to the browser that asked for them, not to the number.
-- Before, a number had one live code, so anyone typing someone's number on
-- /login cancelled the code on their screen, and its 30-second cooldown made
-- them wait. Now a new code only replaces its own browser's last one, and the
-- cooldown is per browser. A number can have a few live codes at once (one
-- per browser asking), up to a ceiling; codes stay unique among open ones,
-- so a texted code still names one challenge, and it still only works texted
-- from its number. Each client IP can ask for a limited number of codes, and
-- the cap across everyone counts only codes that can still be used.

-- Which browser asked for a code. A browser's first code names it with that
-- code's token hash; each later code it asks for (the request carries the
-- last one's token) keeps the name, so a browser's codes share one key while
-- its cookie only ever holds the newest token. Existing codes are each their
-- own browser's first.
alter table public.login_challenges
  add column browser_key text check (browser_key ~ '^[0-9a-f]{64}$');
update public.login_challenges set browser_key = token_hash;
alter table public.login_challenges alter column browser_key set not null;

-- A keyed hash (HMAC-SHA256, hex, under the app's SESSION_SECRET) of the IP
-- address the code was asked from, or of its IPv6 /64, for the per-IP limit.
-- The address itself is never stored. Null when the request didn't say.
-- Rows are deleted once nothing can use them, about 20 minutes after they
-- were asked for, so the hashes go with them.
alter table public.login_challenges
  add column ip_hash text check (ip_hash ~ '^[0-9a-f]{64}$');

-- One live code per browser, instead of per number. open_login_challenge
-- drops the browser's last code before adding its new one; this is the
-- backstop. Texted-in codes aren't covered, so a new code never cancels a
-- login waiting for its browser to pick it up.
drop index public.login_challenges_live_phone_idx;
create unique index login_challenges_live_browser_idx on public.login_challenges (browser_key)
  where verified_at is null and dropped_at is null;

-- A browser's latest code, for its cooldown.
create index login_challenges_browser_created_at_idx
  on public.login_challenges (browser_key, created_at);

-- Codes asked for from an IP lately, for its limit.
create index login_challenges_ip_created_at_idx
  on public.login_challenges (ip_hash, created_at)
  where ip_hash is not null;

-- The previous version returned a timestamp; this one returns why it opened
-- nothing, so it's replaced rather than changed in place.
drop function public.open_login_challenge(text, text, text, timestamptz, timestamptz, integer);

-- Opens a challenge (a code for `p_phone`, shown in one browser) and returns
-- null. Or opens nothing and returns why, and when to try again:
--   {"refused": "ip", "retry_at": ...}       p_ip_hash has asked for
--     p_ip_limit codes in the last p_ip_window_ms
--   {"refused": "browser", "retry_at": ...}  this browser asked for a code
--     under p_cooldown_ms ago (one dropped since doesn't count)
--
-- The browser is the one whose last code's token hash is
-- p_previous_token_hash; with none, this code starts a new browser. Opening
-- drops that browser's code if it hasn't been texted in (whatever its
-- number), so a browser has one live code. Other browsers' codes are left
-- alone unless `p_phone` already has p_phone_limit live codes: then the
-- oldest code of the IP holding the most of them is dropped to make room,
-- so pushing out a code asked from another IP takes as many IPs as the
-- ceiling. Refusing instead would let a few requests block a number for
-- the codes' whole lifetime.
--
-- Calls take turns per IP, per browser and per number (transaction-scoped
-- advisory locks, always taken in that order, so two calls can't wait on
-- each other), so requests at the same moment can't get past a limit or
-- leave a browser two live codes. If the code is already taken by another
-- open challenge, the insert raises 23505, nothing changes, and the app
-- retries with another code. Times come from the app, like the rest of this
-- table's.
create function public.open_login_challenge(
  p_token_hash text,
  p_previous_token_hash text,
  p_ip_hash text,
  p_phone text,
  p_code text,
  p_now timestamptz,
  p_expires_at timestamptz,
  p_cooldown_ms integer,
  p_ip_limit integer,
  p_ip_window_ms integer,
  p_phone_limit integer
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  browser text;
  last_asked timestamptz;
  limit_reached_at timestamptz;
  live_codes integer;
begin
  select browser_key into browser
    from public.login_challenges
    where token_hash = p_previous_token_hash;
  browser := coalesce(browser, p_token_hash);

  if p_ip_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended('login_challenges:ip:' || p_ip_hash, 0));
  end if;
  perform pg_advisory_xact_lock(hashtextextended('login_challenges:browser:' || browser, 0));
  perform pg_advisory_xact_lock(hashtextextended('login_challenges:phone:' || p_phone, 0));

  -- The IP's limit: refused until the oldest of its last p_ip_limit codes
  -- is p_ip_window_ms old.
  if p_ip_hash is not null then
    select created_at into limit_reached_at
      from public.login_challenges
      where ip_hash = p_ip_hash
        and created_at > p_now - p_ip_window_ms * interval '1 millisecond'
      order by created_at desc
      offset p_ip_limit - 1
      limit 1;
    if found then
      return jsonb_build_object(
        'refused', 'ip',
        'retry_at', limit_reached_at + p_ip_window_ms * interval '1 millisecond'
      );
    end if;
  end if;

  -- The browser's cooldown. A code dropped since (pushed out by its
  -- number's ceiling, say) doesn't hold its browser up.
  select max(created_at) into last_asked
    from public.login_challenges
    where browser_key = browser and dropped_at is null;
  if last_asked > p_now - p_cooldown_ms * interval '1 millisecond' then
    return jsonb_build_object(
      'refused', 'browser',
      'retry_at', last_asked + p_cooldown_ms * interval '1 millisecond'
    );
  end if;

  update public.login_challenges
    set dropped_at = p_now
    where browser_key = browser and verified_at is null and dropped_at is null;

  -- The number's ceiling. Each code past it drops the oldest code of
  -- whichever IP holds the most of the number's live codes, counting the
  -- one this request is adding for its own IP (codes with no IP count as
  -- one IP's). So pushing out a code asked from another IP takes as many
  -- IPs as the ceiling.
  select count(*) into live_codes
    from public.login_challenges
    where phone = p_phone and verified_at is null and dropped_at is null and expires_at > p_now;
  for i in 1 .. live_codes - p_phone_limit + 1 loop
    update public.login_challenges
      set dropped_at = p_now
      where id = (
        select id
          from (
            select id, created_at,
                   count(*) over (partition by ip_hash)
                     + case when ip_hash = p_ip_hash then 1 else 0 end as held
              from public.login_challenges
              where phone = p_phone
                and verified_at is null
                and dropped_at is null
                and expires_at > p_now
          ) live
          order by held desc, created_at, id
          limit 1
      );
  end loop;

  insert into public.login_challenges
      (token_hash, browser_key, ip_hash, phone, code, created_at, expires_at)
    values
      (p_token_hash, browser, p_ip_hash, p_phone, p_code, p_now, p_expires_at);
  return null;
end;
$$;

-- Postgres lets everyone execute a new function, and Supabase may grant it
-- to the API roles too. Everything is revoked first, then only the server
-- (secret key, service_role) may call it. It runs with the caller's own
-- rights (security invoker), so it can't do anything the caller couldn't do
-- to the table directly.
revoke all on function public.open_login_challenge(
  text, text, text, text, text, timestamptz, timestamptz, integer, integer, integer, integer
) from public, anon, authenticated, service_role;
grant execute on function public.open_login_challenge(
  text, text, text, text, text, timestamptz, timestamptz, integer, integer, integer, integer
) to service_role;

-- Only the server (secret key, service_role) touches this table, and it
-- still does just what 0008 granted: create challenges, look them up, mark
-- them texted in, used or dropped, and delete old ones. As in later
-- migrations, everything is revoked first, service_role included, so the
-- API roles get only that whatever the project's default privileges; anon
-- and authenticated get nothing, and RLS stays on with no policies.
alter table public.login_challenges enable row level security;
revoke all on table public.login_challenges from anon, authenticated, service_role;
grant select, insert, update, delete on table public.login_challenges to service_role;
