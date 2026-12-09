-- /alerts lets people delete a pending target-price alert so it never
-- fires. 0003 granted service_role only SELECT, INSERT and UPDATE on
-- price_alerts (0007 added columns, not grants), so grant DELETE too. The
-- app only deletes pending alerts, scoped to the logged-in person; alerts
-- that went off stay. A deleted row drops out of the cron check, the
-- "alerts" list and the 10-pending cap with no other change, which a
-- "cancelled" flag would have needed in each of them.
grant delete on table public.price_alerts to service_role;
