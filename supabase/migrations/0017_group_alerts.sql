-- Group alerts: an owner or admin of a group sets a price or percent alert
-- for the whole group by text ("alert degens btc 100000"). They live in
-- price_alerts next to personal alerts, so the cron check, the setter's
-- 10-pending cap and their "alerts" list cover them with no second table.
-- handle stays the setter, and conversation_id where they set it; when one
-- fires, the app texts each of the group's members at that moment instead
-- of that conversation.
alter table public.price_alerts
  -- The group it's for, or null for a personal alert. Deleting the group
  -- deletes its alerts.
  add column group_id bigint references public.groups (id) on delete cascade;

-- A group's alerts, for its page and for the cascade when it's deleted.
create index price_alerts_group_id_idx on public.price_alerts (group_id)
  where group_id is not null;

-- Owners and admins delete a group's pending alerts on its page, and a
-- setter's pending alerts for a group go when they leave it, are removed
-- or stop being an admin. 0003 granted service_role SELECT, INSERT and
-- UPDATE on price_alerts; this adds DELETE. The app only deletes pending
-- alerts; ones that went off stay.
grant delete on table public.price_alerts to service_role;
