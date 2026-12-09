-- Web logins. Someone types their phone number on /login and is shown a
-- 6-digit code; texting that code to the app's number from that phone number
-- proves it's theirs. Nothing is texted to them. Each row is one code shown
-- in one browser for one number: the webhook marks it texted in when the
-- code arrives from that number, then that browser (and only that one)
-- trades it for a session cookie, once.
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
  created_at timestamptz not null default now(),
  -- When the code stops being accepted by text.
  expires_at timestamptz not null,
  -- When the code was texted in from `phone`.
  verified_at timestamptz,
  -- When the browser traded it for a session. Set once.
  used_at timestamptz,
  check (expires_at > created_at),
  check (used_at is null or verified_at is not null)
);

-- A texted code must name one challenge: codes are unique until used.
-- Expired rows keep their code until they're cleaned up, so a new code
-- never matches a stale one.
create unique index login_challenges_open_code_idx on public.login_challenges (code)
  where used_at is null;

-- Cleaning up old challenges, and counting the open ones for the cap.
create index login_challenges_expires_at_idx on public.login_challenges (expires_at);

-- Counting a number's open challenges, for its own cap.
create index login_challenges_phone_idx on public.login_challenges (phone);

-- Only the server (secret key, service_role) touches this table. This
-- project doesn't grant new tables to API roles, so grant exactly what the
-- app does: create challenges, look them up, mark them texted in and used,
-- and delete old or abandoned ones.
alter table public.login_challenges enable row level security;
grant select, insert, update, delete on table public.login_challenges to service_role;
