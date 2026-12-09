-- When each watchlist was last shown, and the prices it showed, so the next
-- time the person texts its name the reply can say how much each item moved
-- since then.
alter table public.watchlists
  -- Null until the list is first shown.
  add column last_checked_at timestamptz,
  -- USD prices at that check, keyed by what each item resolved to ("coin:1",
  -- "token:0x…" in lowercase), not by the text typed: "btc" and "bitcoin"
  -- share a price, and a ticker pointed at a new token starts fresh. Only
  -- prices that came back are kept, so every value is a positive number.
  add column last_prices jsonb not null default '{}'::jsonb
    check (
      jsonb_typeof(last_prices) = 'object'
      and not jsonb_path_exists(last_prices, '$.* ? (@.type() != "number" || @ <= 0)')
    ),
  -- Prices are only kept once the list has been shown.
  add constraint watchlists_last_check_check
    check (last_checked_at is not null or last_prices = '{}'::jsonb);

-- No grant changes: service_role's SELECT and UPDATE on watchlists (from
-- 0004) cover the new columns, which is all the app needs to read and save
-- them. RLS stays on with no policies, and anon and authenticated still get
-- nothing.
