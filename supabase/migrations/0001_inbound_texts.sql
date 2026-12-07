-- Texts people send to the app's msgbubbles number, saved from msgbubbles'
-- message.received webhook. msgbubbles delivers each event at least once,
-- so message_id is unique and redeliveries are ignored.
create table public.inbound_texts (
  id bigint generated always as identity primary key,
  message_id text not null unique,
  conversation_id text not null,
  -- The sender: an E.164 phone number or an iMessage email.
  from_handle text not null,
  -- The app's msgbubbles number the text was sent to.
  to_handle text not null,
  -- Null or empty when the text was only attachments.
  body text,
  -- imessage, sms or whatsapp.
  channel text,
  has_attachments boolean not null default false,
  is_group boolean not null default false,
  -- When msgbubbles received the text, and when this app saved it.
  sent_at timestamptz not null,
  received_at timestamptz not null default now()
);

-- The inbox lists the newest texts first.
create index inbound_texts_sent_at_idx on public.inbound_texts (sent_at desc);

-- Only the server reads and writes this table, with the secret key, which
-- bypasses RLS. Enabling RLS with no policies keeps the publishable key out.
alter table public.inbound_texts enable row level security;
