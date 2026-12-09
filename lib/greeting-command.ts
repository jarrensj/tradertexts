import "server-only";

import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";
import { getUsername } from "./profiles";

// Texts that say hi. The whole text must be one of these: case and
// surrounding punctuation or emoji are ignored ("Hi!", "hey 👋"), but
// "hi there" isn't a greeting.
const GREETING_WORDS = new Set(["hi", "hey", "hello", "yo", "gm", "sup", "howdy"]);

/** Whether a text is a greeting. */
export function greetingCommand(text: string | null): boolean {
  const word = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return GREETING_WORDS.has(word);
}

/**
 * The reply to a greeting: hi by username if the sender has one, and
 * otherwise where to pick one.
 */
export function greetingReply(username: string | null): string {
  if (username) return `Hi @${username} 👋 Text "help" for commands.`;
  // Vercel sets this to the production domain, without a scheme.
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const where = host ? `at https://${host}/settings` : "on the TraderTexts website";
  return `Hi 👋 Text "help" for commands. Pick a username ${where}.`;
}

/**
 * Says hi back if a newly received text is a greeting, by the username the
 * sender set on the website, if any. Returns whether it was a greeting.
 */
export async function answerGreetingCommand(text: NewInboundText): Promise<boolean> {
  if (!greetingCommand(text.body)) return false;

  // The sender's own username, in a reply only they get (group chats get
  // none). Profiles are kept by phone number, so a text from an iMessage
  // email gets the reply without one.
  const username = await getUsername(text.from);
  await replyInConversation({
    conversationId: text.conversationId,
    to: text.from,
    text: greetingReply(username),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `greeting-${text.messageId}`,
  });
  return true;
}
