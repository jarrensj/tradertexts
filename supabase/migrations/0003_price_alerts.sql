-- Price alerts people set by text ("alert btc 50000"). Each fires once: a
-- cron check texts the person when the coin's price reaches the target,
-- then stamps triggered_at.
create table public.price_alerts (
  id bigint generated always as identity primary key,
  -- The inbound text that set the alert. Unique, so a redelivered webhook
  -- doesn't set it twice.
  source_message_id text not null unique,
  -- Where to text when it fires.
  conversation_id text not null,
  -- Who set it: an E.164 phone number or an iMessage email.
  handle text not null,
  -- The coin's CoinMarketCap id, and its symbol for messages.
  coin_id integer not null,
  coin_symbol text not null,
  target_usd numeric not null check (target_usd > 0),
  -- 'above': fire when the price rises to the target. 'below': when it
  -- falls to it. Set from the price when the alert was created.
  direction text not null check (direction in ('above', 'below')),
  created_at timestamptz not null default now(),
  triggered_at timestamptz,
  triggered_price_usd numeric
);

-- Pending alerts: what the cron check scans, and the per-person cap counts.
create index price_alerts_pending_idx on public.price_alerts (handle)
  where triggered_at is null;

-- Only the server (secret key, service_role) touches this table. This
-- project doesn't grant new tables to API roles, so grant exactly what the
-- app does: create alerts, read pending ones, and mark them fired.
alter table public.price_alerts enable row level security;
grant select, insert, update on table public.price_alerts to service_role;
