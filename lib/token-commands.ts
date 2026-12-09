import "server-only";

import { getDexToken, type DexToken } from "./coinmarketcap";
import type { NewInboundText } from "./inbound-texts";
import { replyWhileTyping } from "./msgbubbles";

/** A text that's just a token contract address (0x + 40 hex digits). */
const ADDRESS = /^0x[0-9a-f]{40}$/i;

/** The contract address a text asks about, if it's only an address. */
export function tokenCommand(text: string | null): string | null {
  const value = (text ?? "").trim();
  return ADDRESS.test(value) ? value : null;
}

const COMPACT_USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

/** A token price: cents for $1 and up, four significant digits below. */
function formatPrice(price: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    ...(price >= 1
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { maximumSignificantDigits: 4 }),
  }).format(price);
}

/** "0xd060…9EEC", to name an address in a reply without the whole thing. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * The reply to a Robinhood Chain token address: its market cap and price,
 * from CoinMarketCap's DEX data.
 */
export async function tokenReply(address: string): Promise<string> {
  let token;
  try {
    token = await getDexToken("robinhood", address);
  } catch (error) {
    console.error("CoinMarketCap token lookup failed", error);
    return "Couldn't look up that token right now. Try again in a minute.";
  }
  if (!token) {
    return `No market data for ${shortAddress(address)} on Robinhood Chain. It may not be a token, or it isn't trading yet.`;
  }
  return tokenText(token);
}

/** A token reply's text, for a token CoinMarketCap has market data on. */
export function tokenText(token: DexToken): string {
  const marketCap =
    token.marketCapUsd !== null
      ? `market cap ${COMPACT_USD.format(token.marketCapUsd)}`
      : "market cap unknown";
  const price = token.priceUsd !== null ? `, price ${formatPrice(token.priceUsd)}` : "";
  return `${token.name} (${token.symbol}) on Robinhood Chain: ${marketCap}${price}.`;
}

/**
 * Replies with the token's market cap if a newly received text is just a
 * contract address, showing the typing bubble while it looks the token up.
 * Returns whether it was one.
 */
export async function answerTokenCommand(text: NewInboundText): Promise<boolean> {
  const address = tokenCommand(text.body);
  if (!address) return false;

  await replyWhileTyping({
    conversationId: text.conversationId,
    compose: () => tokenReply(address),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `token-${text.messageId}`,
  });
  return true;
}
