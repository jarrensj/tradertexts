-- "Log out everywhere", from /settings. Web sessions are signed cookies the
-- app keeps no record of, so logging a number out everywhere records a time
-- instead: that number's sessions only count if they were issued at or after
-- it, which ends every earlier one, copies of the cookie included. Someone
-- without a row has never done it. Logging out everywhere again moves the
-- time on.
create table public.session_revocations (
  -- Whose sessions: an E.164 phone number or an iMessage email, lowercase
  -- so a lookup matches however the handle was written, as in opt_outs.
  handle text primary key check (handle <> '' and handle = lower(handle)),
  -- Sessions for this handle issued before this time are logged out. Set
  -- from the app server's clock, which also stamps when sessions are issued.
  valid_after timestamptz not null
);

-- Only the server (secret key, service_role) touches this table. Grant
-- exactly what the app does: look a handle up whenever a logged-in page or
-- action checks its session, and save the time (an upsert, which inserts or
-- updates). Nothing deletes a row. Everything else is revoked first, so the
-- API roles get only that whatever the project's default privileges; anon
-- and authenticated get nothing, and RLS stays on with no policies.
alter table public.session_revocations enable row level security;
revoke all on table public.session_revocations from anon, authenticated, service_role;
grant select, insert, update on table public.session_revocations to service_role;
