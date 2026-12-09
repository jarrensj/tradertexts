import "server-only";

import { knownCoins } from "./coinmarketcap";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";

// Texts that ask what the app can do. The whole text must be one of these:
// case and surrounding punctuation are ignored ("Help!", "commands?").
const HELP_WORDS = new Set(["help", "commands", "menu", "info"]);

/** Whether a text asks for the list of commands. */
export function helpCommand(text: string | null): boolean {
  const word = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return HELP_WORDS.has(word);
}

/** "btc, eth or paxg": the coins' symbols, lowercase, as people text them. */
function coinList(): string {
  const symbols = knownCoins().map((coin) => coin.symbol.toLowerCase());
  return symbols.length > 1
    ? `${symbols.slice(0, -1).join(", ")} or ${symbols.at(-1)}`
    : symbols.join("");
}

/** The reply listing what people can text. */
export function helpReply(): string {
  return [
    "TraderTexts commands:",
    `- ${coinList()}: the price`,
    "- A Robinhood Chain token address: its market cap and price",
    "- alert btc 50000: a text when BTC gets there",
    "- alerts: your pending alerts",
    "- watchlist crypto btc eth: save a watchlist",
    "- A watchlist's name: its prices and change since your last check",
    "- watchlists: your watchlists",
    "- delete watchlist crypto: delete it",
    "- join degens: join a group you're invited to, or ask to",
    "- leave degens: leave a group",
    "- groups: your groups and invites",
    "- alert degens btc 50000: alert everyone in a group you run",
    "- stop: no more texts (start to undo)",
    "Not financial advice.",
  ].join("\n");
}

/**
 * Replies with the list of commands if a newly received text asks for help,
 * even if the sender opted out. Returns whether it did.
 */
export async function answerHelpCommand(text: NewInboundText): Promise<boolean> {
  if (!helpCommand(text.body)) return false;

  await replyInConversation({
    conversationId: text.conversationId,
    to: text.from,
    text: helpReply(),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `help-${text.messageId}`,
    sendWhileOptedOut: "help reply",
  });
  return true;
}
