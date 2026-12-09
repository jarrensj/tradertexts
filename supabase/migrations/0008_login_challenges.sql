-- Web logins. /login shows a 6-digit code; texting it to the app's number
-- proves the sender has that number. Each row is one code shown in one
-- browser: the webhook binds it to the number that texted it in, then that
-- browser (and only that one) trades it for a session cookie, once.
create table public.login_challenges (
  id bigint generated always as identity primary key,
  -- SHA-256 (hex) of the random token in the browser's httpOnly cookie. The
  -- token itself is never stored, so this table alone can't claim a login.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- The code the page shows. It isn't a secret: it's on screen and travels
  -- in a text. What logs someone in is texting it AND holding the token.
  code text not null check (code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now(),
  -- When the code stops being accepted by text.
  expires_at timestamptz not null,
  -- Who texted the code in (an E.164 phone number or an iMessage email),
  -- and when.
  verified_handle text check (verified_handle <> ''),
  verified_at timestamptz,
  -- When the browser traded it for a session. Set once.
  used_at timestamptz,
  check (expires_at > created_at),
  check ((verified_handle is null) = (verified_at is null)),
  check (used_at is null or verified_at is not null)
);

-- A texted code must name one challenge: codes are unique until used.
-- Expired rows keep their code until they're cleaned up, so a new code
-- never matches a stale one.
create unique index login_challenges_open_code_idx on public.login_challenges (code)
  where used_at is null;

-- Cleaning up old challenges, and counting the open ones for the cap.
create index login_challenges_expires_at_idx on public.login_challenges (expires_at);

-- Only the server (secret key, service_role) touches this table. This
-- project doesn't grant new tables to API roles, so grant exactly what the
-- app does: create challenges, look them up, mark them texted in and used,
-- and delete old ones.
alter table public.login_challenges enable row level security;
grant select, insert, update, delete on table public.login_challenges to service_role;
