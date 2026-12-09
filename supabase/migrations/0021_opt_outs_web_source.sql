-- People can now turn texts off on the website (/settings) as well as by
-- texting STOP. 'web' marks an opt-out made there. Like 'text', it's undone
-- by a START texted to the app or by turning texts back on at /settings,
-- never by a START msgbubbles reports from a shared number.
alter table public.opt_outs
  drop constraint opt_outs_source_check,
  add constraint opt_outs_source_check
    check (source in ('text', 'msgbubbles', 'web'));

-- No grant changes: service_role's SELECT, INSERT, UPDATE and DELETE (from
-- 0015) cover turning texts off and on from the website. RLS stays on with
-- no policies, and anon and authenticated still get nothing.
