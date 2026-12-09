-- Screenshots of trading positions read for each person, to cap how many
-- they can have read a day: every read sends the image to an AI model,
-- which costs money. One row per read, and one per refusal that told
-- someone they'd hit the cap. Nothing about the screenshot is kept: no
-- image, no model output, no message.
create table public.screenshot_reads (
  id bigint generated always as identity primary key,
  -- Whose read: an E.164 phone number or an iMessage email, lowercase, the
  -- same form as opt_outs.
  handle text not null check (handle <> '' and handle = lower(handle)),
  -- 'read': a screenshot went to the model. 'refused': one over the cap,
  -- whose person was told so.
  outcome text not null check (outcome in ('read', 'refused')),
  created_at timestamptz not null default now()
);

-- A person's rows in the window, for the count; and everyone's old rows,
-- for deleting them.
create index screenshot_reads_handle_created_at_idx
  on public.screenshot_reads (handle, created_at);
create index screenshot_reads_created_at_idx
  on public.screenshot_reads (created_at);

-- Only the server (secret key, service_role) touches this table, through
-- claim_screenshot_read below. Grant exactly what that does: count rows,
-- add them, and delete ones older than the window. Everything else is
-- revoked first, so the API roles get only that whatever the project's
-- default privileges; anon and authenticated get nothing, and RLS stays on
-- with no policies.
alter table public.screenshot_reads enable row level security;
revoke all on table public.screenshot_reads from anon, authenticated, service_role;
grant select, insert, delete on table public.screenshot_reads to service_role;

-- Claims one screenshot read for `p_handle` under a cap of `p_limit` reads
-- in the last `p_window_seconds`, and returns what to do:
--   'read'    under the cap: the read is counted, go ahead.
--   'refused' over it, and the first time since their last read: tell them.
--   'quiet'   over it, and they've been told: do nothing.
-- Everyone's rows from before the window are deleted on the way, so the
-- table holds about a day of reads, not a history of who sent screenshots.
--
-- Calls for the same handle take turns (a transaction-scoped advisory lock
-- on it), so two screenshots at once can't both take the last read, or both
-- send the notice. Times are the clock's when the lock is held, so rows land
-- in the order the calls ran.
create function public.claim_screenshot_read(
  p_handle text,
  p_limit integer,
  p_window_seconds integer
) returns text
language plpgsql
set search_path = ''
as $$
declare
  now_at timestamptz;
  reads integer;
  last_read timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('screenshot_reads:' || p_handle, 0));
  now_at := clock_timestamp();

  delete from public.screenshot_reads
    where created_at <= now_at - make_interval(secs => p_window_seconds);

  select count(*), max(created_at) into reads, last_read
    from public.screenshot_reads
    where handle = p_handle and outcome = 'read';
  if reads < p_limit then
    insert into public.screenshot_reads (handle, outcome, created_at)
      values (p_handle, 'read', now_at);
    return 'read';
  end if;

  if exists (
    select 1 from public.screenshot_reads
      where handle = p_handle and outcome = 'refused' and created_at >= last_read
  ) then
    return 'quiet';
  end if;
  insert into public.screenshot_reads (handle, outcome, created_at)
    values (p_handle, 'refused', now_at);
  return 'refused';
end;
$$;

-- Postgres lets everyone execute a new function, and Supabase may grant it
-- to the API roles too. Only the server calls this one. It runs with the
-- caller's own rights (security invoker), so it can't do anything the
-- caller couldn't do to the table directly.
revoke all on function public.claim_screenshot_read(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.claim_screenshot_read(text, integer, integer)
  to service_role;
