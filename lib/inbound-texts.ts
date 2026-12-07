import "server-only";

import { appPhoneNumber } from "./msgbubbles";
import { getDb } from "./supabase";

/** A text someone sent to the app's number, as the inbox shows it. */
export type InboundText = {
  id: number;
  message_id: string;
  from_handle: string;
  body: string | null;
  channel: string | null;
  has_attachments: boolean;
  is_group: boolean;
  sent_at: string;
};

// The fields of msgbubbles' message.received event this app keeps. Events
// aren't wrapped in a `data` envelope; other fields are ignored.
type ReceivedEvent = {
  type: "message.received";
  message_id: string;
  conversation_id: string;
  from: string;
  to?: string;
  text?: string | null;
  channel?: string | null;
  has_attachments?: boolean;
  is_group?: boolean;
  created_at: string;
};

function isReceivedEvent(payload: unknown): payload is ReceivedEvent {
  if (!payload || typeof payload !== "object") return false;
  const event = payload as Record<string, unknown>;
  return (
    event.type === "message.received" &&
    typeof event.message_id === "string" &&
    typeof event.conversation_id === "string" &&
    typeof event.from === "string" &&
    (event.to === undefined || typeof event.to === "string") &&
    (event.text == null || typeof event.text === "string") &&
    typeof event.created_at === "string" &&
    !Number.isNaN(Date.parse(event.created_at))
  );
}

/**
 * Saves a verified webhook event if it's a text to this app's number.
 * Returns whether the event was one to keep. Other event types, and texts to
 * other numbers on the same msgbubbles account (every webhook gets every
 * account event), are ignored. Redeliveries of a saved text are no-ops.
 */
export async function saveInboundText(payload: unknown): Promise<boolean> {
  if (!isReceivedEvent(payload)) return false;
  const ourNumber = appPhoneNumber();
  if (payload.to !== undefined && payload.to !== ourNumber) return false;

  const { error } = await getDb()
    .from("inbound_texts")
    .upsert(
      {
        message_id: payload.message_id,
        conversation_id: payload.conversation_id,
        from_handle: payload.from,
        to_handle: payload.to ?? ourNumber,
        body: payload.text ?? null,
        channel: payload.channel ?? null,
        has_attachments: payload.has_attachments ?? false,
        is_group: payload.is_group ?? false,
        sent_at: payload.created_at,
      },
      { onConflict: "message_id", ignoreDuplicates: true },
    );
  if (error) throw new Error(`Saving an inbound text failed: ${error.message}`);
  return true;
}

/** The most recent texts to this app's number, newest first. */
export async function listInboundTexts(limit = 200): Promise<InboundText[]> {
  const { data, error } = await getDb()
    .from("inbound_texts")
    .select("id, message_id, from_handle, body, channel, has_attachments, is_group, sent_at")
    .eq("to_handle", appPhoneNumber())
    .order("sent_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Loading inbound texts failed: ${error.message}`);
  return data;
}
