import "server-only";

import { getDexToken } from "./coinmarketcap";
import { getDexScreenerToken } from "./dexscreener";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";

// TODO: For Robinhood stock tokens CoinMarketCap and DexScreener don't
// price, use Robinhood's token registry (api.robinhood.com/rhj/assets) with
// on-chain total supply.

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
function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * The reply to a Robinhood Chain token address: its market cap and price.
 * CoinMarketCap's DEX data comes first; DexScreener fills in when
 * CoinMarketCap fails or doesn't know the token.
 */
export async function tokenReply(address: string): Promise<string> {
  let failures = 0;
  let token: {
    name: string;
    symbol: string;
    priceUsd: number | null;
    marketCapUsd: number | null;
    fdvUsd?: number | null;
  } | null = null;

  try {
    token = await getDexToken("robinhood", address);
  } catch (error) {
    failures++;
    console.error("CoinMarketCap token lookup failed", error);
  }
  if (!token) {
    try {
      token = await getDexScreenerToken("robinhood", address);
    } catch (error) {
      failures++;
      console.error("DexScreener token lookup failed", error);
    }
  }

  if (!token) {
    return failures === 2
      ? "Couldn't look up that token right now. Try again in a minute."
      : `No market data for ${shortAddress(address)} on Robinhood Chain. It may not be a token, or it isn't trading yet.`;
  }

  const value =
    token.marketCapUsd !== null
      ? `market cap ${COMPACT_USD.format(token.marketCapUsd)}`
      : token.fdvUsd
        ? `fully diluted value ${COMPACT_USD.format(token.fdvUsd)}`
        : "market cap unknown";
  const price = token.priceUsd !== null ? `, price ${formatPrice(token.priceUsd)}` : "";
  return `${token.name} (${token.symbol}) on Robinhood Chain: ${value}${price}.`;
}

/**
 * Replies with the token's market cap if a newly received text is just a
 * contract address. Returns whether it was one.
 */
export async function answerTokenCommand(text: NewInboundText): Promise<boolean> {
  const address = tokenCommand(text.body);
  if (!address) return false;

  await replyInConversation({
    conversationId: text.conversationId,
    text: await tokenReply(address),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `token-${text.messageId}`,
  });
  return true;
}
