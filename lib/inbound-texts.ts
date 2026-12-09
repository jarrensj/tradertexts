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

/**
 * The conversation `handle` last texted this app's number from, outside
 * group chats: where to text them when nothing they just sent is being
 * answered, like an alert set on the website going off. Null if they've
 * never texted it.
 */
export async function latestConversationId(handle: string): Promise<string | null> {
  const { data, error } = await getDb()
    .from("inbound_texts")
    .select("conversation_id")
    .eq("from_handle", handle)
    .eq("to_handle", appPhoneNumber())
    .eq("is_group", false)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Loading a conversation failed: ${error.message}`);
  return (data as { conversation_id: string } | null)?.conversation_id ?? null;
}
