-- People who opted out of texts by texting STOP (or another opt-out word).
-- Until they text START, the app sends them nothing but the one text
-- confirming their STOP and replies to HELP: no command replies, alerts or
-- texts from /send. Deleting a row opts that person back in. On the app's
-- dedicated msgbubbles number, keeping this list is up to the app.
create table public.opt_outs (
  -- Who opted out: an E.164 phone number or an iMessage email, lowercase so
  -- a lookup matches however the handle was written.
  handle text primary key check (handle <> '' and handle = lower(handle)),
  opted_out_at timestamptz not null default now(),
  -- 'text': they texted STOP to the app's own number. 'msgbubbles':
  -- msgbubbles reported an opt-out on one of the account's shared numbers
  -- (a conversation.opted_out event). A START on a shared number only undoes
  -- a 'msgbubbles' opt-out; a START texted to the app undoes either.
  source text not null check (source in ('text', 'msgbubbles'))
);

-- Only the server (secret key, service_role) touches this table. Grant
-- exactly what the app does: look opt-outs up before every text, record
-- them (an insert that skips duplicates), mark one as texted to the app, and
-- delete them on START. Everything else is revoked first, so the API roles
-- get only that whatever the project's default privileges; anon and
-- authenticated get nothing, and RLS stays on with no policies.
alter table public.opt_outs enable row level security;
revoke all on table public.opt_outs from anon, authenticated, service_role;
grant select, insert, update, delete on table public.opt_outs to service_role;
