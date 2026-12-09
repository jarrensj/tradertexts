-- Percent-move alerts ("alert btc 5%"): fire once when the coin's price moves
-- that percent either way from its price when the alert was set. They live
-- in price_alerts next to price-target alerts, so the per-person cap, the
-- pending index and the cron check cover both kinds.
alter table public.price_alerts
  -- 'price': fire at target_usd, in direction. 'percent': fire on a move of
  -- percent from baseline_usd. Existing rows are all price alerts.
  add column kind text not null default 'price' check (kind in ('price', 'percent')),
  -- The move, in percent: 5 is 5%. Under 100, since a 100% fall is $0.
  add column percent numeric check (percent > 0 and percent < 100),
  -- The price when the alert was set, that the move is measured from.
  add column baseline_usd numeric check (baseline_usd > 0),
  -- 0003 made these required for every alert. Percent alerts have neither,
  -- so they're now required per kind by the check below. 0003's own checks
  -- (target_usd > 0, direction 'above' or 'below') still apply when set.
  alter column target_usd drop not null,
  alter column direction drop not null;

-- Each kind has exactly the fields it needs, and none of the other kind's.
alter table public.price_alerts
  add constraint price_alerts_kind_fields_check check (
    (kind = 'price'
      and target_usd is not null and direction is not null
      and percent is null and baseline_usd is null)
    or (kind = 'percent'
      and percent is not null and baseline_usd is not null
      and target_usd is null and direction is null)
  );

-- No grant changes: 0003 granted service_role select, insert and update on
-- the whole table, which covers the new columns.
