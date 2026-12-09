import "server-only";

import { createHash } from "node:crypto";
import { appPhoneNumber, isOptedOutError, replyInConversation } from "./msgbubbles";
import { getDb } from "./supabase";

// Texts sent on a group's behalf go to each person on their own, from the
// app's number, in the one-to-one conversation they already have with it.
// Never a shared group chat: that would show everyone's number to everyone.

/**
 * The conversation `handle` last texted the app's number from, outside
 * group chats: where to text them about a group. Everyone a group can
 * reach has one, since only people with a username are ever texted, and
 * setting a username takes logging in, which takes texting the app a code
 * one-to-one (codes from group chats are ignored). Null if there's none.
 */
async function directConversationId(handle: string): Promise<string | null> {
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

/**
 * Texts one person about a group, in their own conversation with the app.
 * Returns false, sending nothing, when they've never texted the app
 * one-to-one (the app doesn't start conversations) or they texted STOP.
 * Callers treat both the same, so a group never learns who opted out.
 * Throws if the send fails otherwise. A repeated idempotency key returns
 * the first send instead of texting twice.
 */
export async function textPerson({
  handle,
  text,
  idempotencyKey,
}: {
  handle: string;
  text: string;
  idempotencyKey: string;
}): Promise<boolean> {
  const conversationId = await directConversationId(handle);
  if (!conversationId) return false;
  try {
    await replyInConversation({ conversationId, to: handle, text, idempotencyKey });
  } catch (error) {
    if (isOptedOutError(error)) return false;
    throw error;
  }
  return true;
}

/**
 * A short, stable stand-in for a handle in idempotency keys, so keys tell
 * people apart without carrying their number.
 */
export function handleKey(handle: string): string {
  return createHash("sha256").update(`group-text.${handle}`).digest("hex").slice(0, 16);
}

/** How a text names where to manage groups: a link if the site's known. */
export function groupsLink(path = "/groups"): string {
  // Vercel sets this to the production domain, without a scheme.
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}${path}` : "the TraderTexts website";
}

/**
 * Runs `send` for each item, a few at a time, so texting a whole group
 * doesn't take one round trip per member in a row.
 */
export async function forEachInBatches<T>(
  items: readonly T[],
  send: (item: T) => Promise<void>,
  batchSize = 5,
): Promise<void> {
  for (let start = 0; start < items.length; start += batchSize) {
    await Promise.all(items.slice(start, start + batchSize).map(send));
  }
}
