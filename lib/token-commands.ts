import "server-only";

import { getDexToken, type DexToken } from "./coinmarketcap";
import type { NewInboundText } from "./inbound-texts";
import { replyWhileTyping } from "./msgbubbles";
import { getRobinhoodToken, type RobinhoodToken } from "./robinhood-tokens";

/** A text that's just a token contract address (0x + 40 hex digits). */
const ADDRESS = /^0x[0-9a-f]{40}$/i;

// Robinhood Chain stock tokens people can text by ticker ("nvda"), and their
// contract addresses. A fixed, hand-checked list: each address is the
// Robinhood Chain contract on CoinMarketCap's page for "<Company> Tokenized
// Stock (Robinhood)", and CoinMarketCap's DEX page for it shows a price and
// market cap. New stock tokens need adding here. No ticker may also be a
// coin name ("btc") or another command's word, so no text matches two
// commands.
const STOCK_TOKENS = new Map<string, string>([
  ["aapl", "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9"], // Apple
  ["amd", "0x86923f96303D656E4aa86D9d42D1e57ad2023fdC"], // AMD
  ["amzn", "0x12f190a9F9d7D37a250758b26824B97CE941bF54"], // Amazon
  ["coin", "0x6330D8C3178a418788dF01a47479c0ce7CCF450b"], // Coinbase
  ["crcl", "0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5"], // Circle
  ["googl", "0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3"], // Alphabet Class A
  ["meta", "0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35"], // Meta Platforms
  ["msft", "0xe93237C50D904957Cf27E7B1133b510C669c2e74"], // Microsoft
  ["mstr", "0xec262a75e413fAfD0dF80480274532C79D42da09"], // Strategy
  ["nvda", "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC"], // NVIDIA
  ["pltr", "0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A"], // Palantir
  ["tsla", "0x322F0929c4625eD5bAd873c95208D54E1c003b2d"], // Tesla
]);

/**
 * The contract address a text asks about: the text itself if it's only an
 * address, or the stock token's if it's only a known ticker. A ticker is
 * read like a price command: case, a leading "$" and surrounding
 * punctuation are ignored ("NVDA", "$tsla", "nvda?"), but "nvda price"
 * isn't a command.
 */
export function tokenCommand(text: string | null): string | null {
  const value = (text ?? "").trim();
  if (ADDRESS.test(value)) return value;
  const ticker = value.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return STOCK_TOKENS.get(ticker) ?? null;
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
 * The reply to a Robinhood Chain token address: its market cap and price.
 * CoinMarketCap's DEX data comes first; for Robinhood stock tokens,
 * Robinhood's own prices and the onchain supply fill in when CoinMarketCap
 * fails or doesn't know the token.
 */
export async function tokenReply(address: string): Promise<string> {
  let failures = 0;
  let token: DexToken | RobinhoodToken | null = null;

  try {
    token = await getDexToken("robinhood", address);
  } catch (error) {
    failures++;
    console.error("CoinMarketCap token lookup failed", error);
  }
  if (!token) {
    try {
      token = await getRobinhoodToken(address);
    } catch (error) {
      failures++;
      console.error("Robinhood token lookup failed", error);
    }
  }

  if (!token) {
    return failures === 2
      ? "Couldn't look up that token right now. Try again in a minute."
      : `No market data for ${shortAddress(address)} on Robinhood Chain. It may not be a token, or it isn't trading yet.`;
  }
  return tokenText(token);
}

/**
 * A token reply's text, for a token CoinMarketCap has market data on.
 * `change` goes after the price, e.g. ", +2.3%" in a watchlist.
 */
export function tokenText(token: DexToken, change = ""): string {
  const marketCap =
    token.marketCapUsd !== null
      ? `market cap ${COMPACT_USD.format(token.marketCapUsd)}`
      : "market cap unknown";
  const price = token.priceUsd !== null ? `, price ${formatPrice(token.priceUsd)}` : "";
  return `${token.name} (${token.symbol}) on Robinhood Chain: ${marketCap}${price}${change}.`;
}

/**
 * Replies with the token's market cap if a newly received text is just a
 * contract address or a stock ticker, showing the typing bubble while it
 * looks the token up. Returns whether it was one.
 */
export async function answerTokenCommand(text: NewInboundText): Promise<boolean> {
  const address = tokenCommand(text.body);
  if (!address) return false;

  await replyWhileTyping({
    conversationId: text.conversationId,
    to: text.from,
    compose: () => tokenReply(address),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `token-${text.messageId}`,
  });
  return true;
}
