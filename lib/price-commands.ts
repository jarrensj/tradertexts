import "server-only";

import { BITCOIN, ETHEREUM, getUsdPrice, type Coin } from "./coinmarketcap";
import type { NewInboundText } from "./inbound-texts";
import { replyWhileTyping } from "./msgbubbles";

// Texts that ask for a price. The whole text must be the command: case,
// a leading "$", and surrounding punctuation are ignored ("BTC", "$btc",
// "eth?"), but "btc price" isn't a command.
const COMMANDS = new Map<string, Coin>([
  ["btc", BITCOIN],
  ["bitcoin", BITCOIN],
  ["eth", ETHEREUM],
  ["ethereum", ETHEREUM],
]);

const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/** The coin a text asks the price of, if it's a price command. */
export function priceCommand(text: string | null): Coin | null {
  const word = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return COMMANDS.get(word) ?? null;
}

/** The reply to a price command: the coin's USD price, or why it's missing. */
export async function priceReply(coin: Coin): Promise<string> {
  try {
    const price = await getUsdPrice(coin);
    return `${coin.name} (${coin.symbol}): ${USD.format(price)}`;
  } catch (error) {
    console.error(`Fetching the ${coin.symbol} price failed`, error);
    return `Couldn't get the ${coin.name} price right now. Try again in a minute.`;
  }
}

/**
 * Replies with the price if a newly received text is a price command,
 * showing the typing bubble while it looks the price up. Group chats are
 * left alone.
 */
export async function answerPriceCommand(text: NewInboundText): Promise<void> {
  if (text.isGroup) return;
  const coin = priceCommand(text.body);
  if (!coin) return;

  await replyWhileTyping({
    conversationId: text.conversationId,
    compose: () => priceReply(coin),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `price-${text.messageId}`,
  });
}
