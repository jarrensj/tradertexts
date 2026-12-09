import "server-only";

import { appPhoneNumber } from "./msgbubbles";
import { getDb } from "./supabase";

/** A text this webhook delivery saved for the first time. */
export type NewInboundText = {
  messageId: string;
  conversationId: string;
  /** The sender: an E.164 phone number or an iMessage email. */
  from: string;
  body: string | null;
  isGroup: boolean;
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

// TODO: Add Terms of Service and Privacy Policy pages before anyone outside
// the team texts this number: the app stores senders' numbers and texts.
/**
 * Saves a verified webhook event if it's a text to this app's number.
 * Returns the text when this delivery saved it for the first time, and null
 * otherwise: other event types and texts to other numbers on the same
 * msgbubbles account (every webhook gets every account event) are ignored,
 * and a redelivery of a saved text is a no-op.
 */
export async function saveInboundText(
  payload: unknown,
): Promise<NewInboundText | null> {
  if (!isReceivedEvent(payload)) return null;
  const ourNumber = appPhoneNumber();
  if (payload.to !== undefined && payload.to !== ourNumber) return null;

  const { data, error } = await getDb()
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
    )
    // A skipped duplicate returns no row.
    .select("id");
  if (error) throw new Error(`Saving an inbound text failed: ${error.message}`);
  if (data.length === 0) return null;
  return {
    messageId: payload.message_id,
    conversationId: payload.conversation_id,
    from: payload.from,
    body: payload.text ?? null,
    isGroup: payload.is_group ?? false,
  };
}
