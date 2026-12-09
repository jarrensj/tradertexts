import "server-only";

import { countRecentTexts, type NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";

// The most texts one sender gets answered in a rolling hour. Answering a
// text can cost CoinMarketCap credits (up to about 10 for a watchlist of
// stock tokens), a typing bubble and a reply, so without a cap one scripted
// sender could use up the monthly CoinMarketCap and msgbubbles quotas, and
// prices, alerts and logging in would stop for everyone. Every one-to-one
// text counts, answered or not; group chats don't. TEXT_LIMIT_REPLY says
// "an hour", so change it with the window.
const TEXT_LIMIT = 30;
const TEXT_LIMIT_WINDOW_MS = 60 * 60 * 1000;

/** The one text someone gets when they go over the limit. */
export const TEXT_LIMIT_REPLY = `TraderTexts answers up to ${TEXT_LIMIT} texts an hour, and you've hit that. Try again in a bit.`;

/**
 * Whether a newly received text is over its sender's limit, in which case
 * nothing else may answer it. The first text over the limit gets
 * TEXT_LIMIT_REPLY; the ones after it get nothing until the sender is back
 * under. Callers handle STOP and START first, so those always work.
 */
export async function answerOverTextLimit(text: NewInboundText): Promise<boolean> {
  const count = await countRecentTexts(text, TEXT_LIMIT_WINDOW_MS);
  if (count <= TEXT_LIMIT) return false;

  const first = count === TEXT_LIMIT + 1;
  // No phone number or text in the log: the message id finds the row.
  console.warn(
    `Text limit: not answering message ${text.messageId}, its sender's text ${count} in the last hour${first ? "; sending the notice" : ""}`,
  );
  if (first) {
    await replyInConversation({
      conversationId: text.conversationId,
      to: text.from,
      text: TEXT_LIMIT_REPLY,
      // Texts answered at the same moment can each count as the first over,
      // so the key is the sender and the clock hour the text came in, not
      // the text: one notice per sender per hour, however many race.
      idempotencyKey: `text-limit-${text.from}-${Math.floor(Date.parse(text.receivedAt) / TEXT_LIMIT_WINDOW_MS)}`,
    });
  }
  return true;
}
