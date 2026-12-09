import "server-only";

import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";
import { optIn, optOut, optOutKeyword } from "./opt-outs";

/** The one text confirming a STOP. After it, nothing goes out but HELP replies. */
export const OPTED_OUT_REPLY =
  "You're unsubscribed from TraderTexts and won't get more texts. Text START to resubscribe.";

/** The text confirming a START. */
export const OPTED_IN_REPLY = `You're resubscribed to TraderTexts. Text "help" for commands.`;

/**
 * Opts the sender out if a newly received text is STOP (or another opt-out
 * word) and confirms it once, or back in if it's START, UNSTOP or YES and
 * they'd opted out, and confirms that. A STOP while already opted out, or a
 * START while not, sends nothing. Returns whether the text was one of these
 * words.
 */
export async function answerOptOutCommand(text: NewInboundText): Promise<boolean> {
  const keyword = optOutKeyword(text.body);
  if (!keyword) return false;

  if (keyword === "opt-out") {
    if (await optOut(text.from, { source: "text" })) {
      await replyInConversation({
        conversationId: text.conversationId,
        to: text.from,
        text: OPTED_OUT_REPLY,
        // One confirmation per STOP, even if this runs twice.
        idempotencyKey: `stop-${text.messageId}`,
        sendWhileOptedOut: "opt-out confirmation",
      });
    }
    return true;
  }

  if (await optIn(text.from)) {
    await replyInConversation({
      conversationId: text.conversationId,
      to: text.from,
      text: OPTED_IN_REPLY,
      // One confirmation per START, even if this runs twice.
      idempotencyKey: `start-${text.messageId}`,
    });
  }
  return true;
}
