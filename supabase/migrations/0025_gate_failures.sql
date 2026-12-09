-- Wrong passwords typed into the site gate (SITE_PASSWORD, which guards
-- /send and /inbox), so the password can't be guessed without limit: each
-- client gets a few wrong tries in a window, and everyone together a few
-- more (the numbers are in lib/gate-failures.ts). Each row is one attempt a
-- limit let through. It's written before the password is checked and
-- deleted, with the client's other rows, if the password was right, so the
-- rows are wrong passwords (and, for a moment, attempts being checked).
-- Attempts refused by a limit aren't written: their password isn't checked.
-- Rows older than the longest window are deleted on the next attempt, and
-- the global limit caps how many a window can hold, so the table stays
-- small.
create table public.gate_failures (
  id bigint generated always as identity primary key,
  -- Who tried: HMAC-SHA256 (hex) of the client's IP address (an IPv6
  -- address's /64), keyed by SESSION_SECRET. The address itself is never
  -- stored, and without the secret the hash can't be matched back to one.
  client_hash text not null check (client_hash ~ '^[0-9a-f]{64}$'),
  -- When it was tried. Times come from the app, like login_challenges'.
  failed_at timestamptz not null
);

-- A client's recent failures, for its limit and for forgetting them.
create index gate_failures_client_hash_failed_at_idx
  on public.gate_failures (client_hash, failed_at);

-- Everyone's recent failures, for the global limit and the cleanup.
create index gate_failures_failed_at_idx on public.gate_failures (failed_at);

-- Only the server (secret key, service_role) touches this table. Grant
-- exactly what the app does: count failures and add one (in
-- start_gate_attempt, which runs with the caller's rights), and delete a
-- client's after the right password and old ones. Nothing updates a row.
-- Everything else is revoked first, so the API roles get only that whatever
-- the project's default privileges; anon and authenticated get nothing, and
-- RLS stays on with no policies.
alter table public.gate_failures enable row level security;
revoke all on table public.gate_failures from anon, authenticated, service_role;
grant select, insert, delete on table public.gate_failures to service_role;

-- Starts a password attempt by `p_client_hash` at `p_now`. If neither
-- limit is reached, it counts the attempt as a failure and returns no rows;
-- the app checks the password next, and deletes the client's failures if it
-- was right. Otherwise it counts nothing and returns a row for each limit
-- reached: 'client' (`p_client_limit` failures from this client within
-- `p_client_window_ms`) or 'everyone' (`p_global_limit` from all clients
-- within `p_global_window_ms`), with when it frees up, which is when the
-- failure that reached it leaves the window. Failures older than both
-- windows are deleted first.
--
-- Calls take turns (a transaction-scoped advisory lock), so requests at the
-- same moment can't all get under a limit: once it's reached, the rest are
-- refused. Times come from the app, like the rest of this table's.
create function public.start_gate_attempt(
  p_client_hash text,
  p_now timestamptz,
  p_client_limit integer,
  p_client_window_ms integer,
  p_global_limit integer,
  p_global_window_ms integer
) returns table (limited_by text, retry_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  client_since timestamptz := p_now - p_client_window_ms * interval '1 millisecond';
  global_since timestamptz := p_now - p_global_window_ms * interval '1 millisecond';
  reaching timestamptz;
  limited boolean := false;
begin
  perform pg_advisory_xact_lock(hashtextextended('gate_failures', 0));

  delete from public.gate_failures as f
    where f.failed_at <= least(client_since, global_since);

  -- The client's newest failure that makes up its limit, if it has that
  -- many in its window.
  select f.failed_at into reaching
    from public.gate_failures as f
    where f.client_hash = p_client_hash and f.failed_at > client_since
    order by f.failed_at desc
    limit 1 offset p_client_limit - 1;
  if reaching is not null then
    limited := true;
    limited_by := 'client';
    retry_at := reaching + p_client_window_ms * interval '1 millisecond';
    return next;
  end if;

  select f.failed_at into reaching
    from public.gate_failures as f
    where f.failed_at > global_since
    order by f.failed_at desc
    limit 1 offset p_global_limit - 1;
  if reaching is not null then
    limited := true;
    limited_by := 'everyone';
    retry_at := reaching + p_global_window_ms * interval '1 millisecond';
    return next;
  end if;

  if not limited then
    insert into public.gate_failures (client_hash, failed_at)
      values (p_client_hash, p_now);
  end if;
end;
$$;

-- Postgres lets everyone execute a new function, and Supabase may grant it
-- to the API roles too. Only the server calls this one. It runs with the
-- caller's own rights (security invoker), so it can't do anything the
-- caller couldn't do to the table directly.
revoke all on function public.start_gate_attempt(text, timestamptz, integer, integer, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.start_gate_attempt(text, timestamptz, integer, integer, integer, integer)
  to service_role;
