import "server-only";

import { BITCOIN, ETHEREUM, getUsdPrice, type Coin } from "./coinmarketcap";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";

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
    return priceText(coin, await getUsdPrice(coin));
  } catch (error) {
    console.error(`Fetching the ${coin.symbol} price failed`, error);
    return `Couldn't get the ${coin.name} price right now. Try again in a minute.`;
  }
}

/** A price reply's text: "Bitcoin (BTC): $91,234.50". */
export function priceText(coin: Coin, price: number): string {
  return `${coin.name} (${coin.symbol}): ${USD.format(price)}`;
}

/**
 * Replies with the price if a newly received text is a price command.
 * Returns whether it was one.
 */
export async function answerPriceCommand(text: NewInboundText): Promise<boolean> {
  const coin = priceCommand(text.body);
  if (!coin) return false;

  await replyInConversation({
    conversationId: text.conversationId,
    text: await priceReply(coin),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `price-${text.messageId}`,
  });
  return true;
}
