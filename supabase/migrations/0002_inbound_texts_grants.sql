-- 0001 created inbound_texts without granting it to any API role, and this
-- project doesn't grant new tables to them automatically, so the server's
-- secret key (the service_role) got "permission denied" reading and writing
-- it. Grant only what the app does: save texts (an insert that skips
-- duplicates) and list them. anon and authenticated get nothing, and RLS
-- stays on with no policies.
grant select, insert on table public.inbound_texts to service_role;
