-- The text limit: every text someone sends (but STOP and START) first counts
-- how many they sent in the hour before it, by when this app saved them.
-- This index lets that count read just one sender's newest rows.
create index inbound_texts_from_handle_received_at_idx
  on public.inbound_texts (from_handle, received_at desc);

-- No grant changes: service_role's SELECT on inbound_texts (from 0002)
-- covers the count. RLS stays on with no policies, and anon and
-- authenticated still get nothing.
