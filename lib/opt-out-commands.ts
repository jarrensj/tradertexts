import "server-only";

import type { NewInboundText } from "./inbound-texts";
import { isOptedOutError, replyInConversation, sendText } from "./msgbubbles";
import { optIn, optOut, optOutHandle, optOutKeyword } from "./opt-outs";

/** The one text confirming a STOP. After it, nothing goes out but HELP replies. */
export const OPTED_OUT_REPLY =
  "You're unsubscribed from TraderTexts and won't get more texts. Text START to resubscribe.";

/** The text confirming a START, or texts turned back on at /settings. */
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

/**
 * Turns `handle`'s texts back on from /settings and, if they were off,
 * confirms it with the same text a START gets. There's no conversation to
 * reply in, so it's texted from the app's number, and only once the opt-out
 * is gone, so the opt-out guard lets it through. The key is the opt-out it
 * ended: one confirmation each time texts were off, however often this
 * runs. Returns whether texts were off.
 */
export async function optInFromWeb(handle: string): Promise<boolean> {
  const optedOutAt = await optIn(handle);
  if (!optedOutAt) return false;
  try {
    await sendText({
      to: handle,
      text: OPTED_IN_REPLY,
      idempotencyKey: `web-start-${optOutHandle(handle)}-${Date.parse(optedOutAt)}`,
    });
  } catch (error) {
    // Texts are on either way. If they were turned off again meanwhile,
    // there's nothing to confirm.
    if (!isOptedOutError(error)) {
      console.error("Confirming texts turned on at /settings failed", error);
    }
  }
  return true;
}
