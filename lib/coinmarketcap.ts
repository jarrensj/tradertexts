import "server-only";

import { cacheLife } from "next/cache";

// CoinMarketCap's API, for crypto prices. Docs: https://coinmarketcap.com/api/
const API_URL = "https://pro-api.coinmarketcap.com";

/**
 * How long, in seconds, an answer from CoinMarketCap is reused before it's
 * asked again: 55, or PRICE_CACHE_SECONDS if that's set (tests shorten it).
 * Answers are kept with "use cache: remote", which on Vercel is its Runtime
 * Cache, so every instance shares them: texts, the alert check and the
 * landing page within the same minute share one lookup. A price can be up
 * to this old. It's just under the alert check's one minute, so each check
 * gets a newer price than the last one did. A failed lookup isn't kept, so
 * the next one tries again.
 */
const CACHE_SECONDS = cacheSeconds(process.env.PRICE_CACHE_SECONDS);

function cacheSeconds(value: string | undefined): number {
  const seconds = Number(value);
  return value && Number.isFinite(seconds) && seconds > 0 ? seconds : 55;
}

/** A coin, by CoinMarketCap id (ids are stable; symbols can be shared). */
export type Coin = { id: number; symbol: string; name: string };

export const BITCOIN: Coin = { id: 1, symbol: "BTC", name: "Bitcoin" };
export const ETHEREUM: Coin = { id: 1027, symbol: "ETH", name: "Ethereum" };

// Real-world assets: tokens backed by gold, and by US Treasuries. Only ones
// CoinMarketCap has a price for; it lists treasury tokens like OUSG, BUIDL,
// USTB and USYC, but without prices.
export const PAX_GOLD: Coin = { id: 4705, symbol: "PAXG", name: "PAX Gold" };
export const TETHER_GOLD: Coin = { id: 5176, symbol: "XAUt", name: "Tether Gold" };
export const ONDO_USDY: Coin = {
  id: 29256,
  symbol: "USDY",
  name: "Ondo US Dollar Yield",
};

const COINS = [BITCOIN, ETHEREUM, PAX_GOLD, TETHER_GOLD, ONDO_USDY];

// What people can call each coin in a text.
const COIN_NAMES = new Map<string, Coin>([
  ["btc", BITCOIN],
  ["bitcoin", BITCOIN],
  ["eth", ETHEREUM],
  ["ethereum", ETHEREUM],
  ["paxg", PAX_GOLD],
  ["xaut", TETHER_GOLD],
  ["usdy", ONDO_USDY],
]);

/** Every coin people can ask about, in the order the help text lists them. */
export function knownCoins(): readonly Coin[] {
  return COINS;
}

/** The coin a word names ("btc", "Ethereum", ...), if any. */
export function coinNamed(word: string): Coin | null {
  return COIN_NAMES.get(word.toLowerCase()) ?? null;
}

/** The coin with this CoinMarketCap id, if it's one the app knows. */
export function coinById(id: number): Coin | null {
  return COINS.find((coin) => coin.id === id) ?? null;
}

/**
 * The coin's latest USD price, from the lookup getUsdPrices shares. Throws if
 * that fails or CoinMarketCap left this coin out.
 */
export async function getUsdPrice(coin: Coin): Promise<number> {
  const price = (await getUsdPrices([coin])).get(coin.id);
  if (price === undefined) throw new Error(`CoinMarketCap has no ${coin.symbol} price`);
  return price;
}

/**
 * The latest USD price of each of these coins that has one, by id. Every
 * coin the app knows is looked up together and shared for CACHE_SECONDS, so
 * this costs one API credit at most, and none if anything asked in the last
 * minute. A coin CoinMarketCap left out is just missing, so a caller can say
 * it couldn't get that one and still show the rest. Throws if the request
 * fails.
 */
export async function getUsdPrices(coins: readonly Coin[]): Promise<Map<number, number>> {
  const prices = new Map<number, number>();
  if (coins.length === 0) return prices;
  const known = await knownCoinPrices();
  for (const coin of coins) {
    const price = known[coin.id];
    if (price !== undefined) prices.set(coin.id, price);
  }
  return prices;
}

/**
 * The latest USD price of every coin the app knows, by id, in one request:
 * one API credit (CoinMarketCap charges one per 100 or more coins returned).
 * Shared by everyone for CACHE_SECONDS. Throws, so nothing is kept, if the
 * request fails or no price comes back.
 */
async function knownCoinPrices(): Promise<Record<number, number>> {
  "use cache: remote";
  cacheLife({ revalidate: CACHE_SECONDS, expire: CACHE_SECONDS });

  const apiKey = process.env.COINMARKETCAP_API_KEY;
  if (!apiKey) throw new Error("COINMARKETCAP_API_KEY is not set");
  const ids = COINS.map((coin) => coin.id);

  const response = await fetch(
    `${API_URL}/v2/cryptocurrency/quotes/latest?id=${ids.join(",")}&convert=USD`,
    { headers: { "X-CMC_PRO_API_KEY": apiKey, Accept: "application/json" } },
  );
  // Responses carry { status: { error_code, error_message }, data: { [id]: … } }.
  const body = (await response.json()) as {
    status?: { error_code?: number; error_message?: string | null };
    data?: Record<string, { quote?: { USD?: { price?: number } } }>;
  };
  const prices: Record<number, number> = {};
  for (const id of ids) {
    const price = body.data?.[id]?.quote?.USD?.price;
    if (typeof price === "number") prices[id] = price;
  }
  if (!response.ok || body.status?.error_code || Object.keys(prices).length === 0) {
    throw new Error(
      `CoinMarketCap quote for ${ids.join(",")} failed (${response.status}): ${body.status?.error_message ?? "no prices"}`,
    );
  }
  return prices;
}

/** A DEX-traded token's market data. Numbers are USD; null when unknown. */
export type DexToken = {
  name: string;
  symbol: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
};

/**
 * A token's market data from CoinMarketCap's DEX API, by contract address on
 * a platform (e.g. "robinhood" for Robinhood Chain). Null when CoinMarketCap
 * has no data for the address (that lookup costs no credit); one API credit
 * otherwise. Shared by everyone for CACHE_SECONDS per address (as written),
 * so a token looked up in the last minute costs nothing. Throws, so nothing
 * is kept, if the request fails.
 */
export async function getDexToken(
  platform: string,
  address: string,
): Promise<DexToken | null> {
  "use cache: remote";
  cacheLife({ revalidate: CACHE_SECONDS, expire: CACHE_SECONDS });

  const apiKey = process.env.COINMARKETCAP_API_KEY;
  if (!apiKey) throw new Error("COINMARKETCAP_API_KEY is not set");

  const params = new URLSearchParams({ platform, address });
  const response = await fetch(`${API_URL}/v1/dex/token?${params}`, {
    headers: { "X-CMC_PRO_API_KEY": apiKey, Accept: "application/json" },
  });
  // { status: { error_code: "0", ... }, data: { n, sym, p, mcap, ... } },
  // with an empty data object for addresses it doesn't know. Numbers are
  // strings.
  const body = (await response.json()) as {
    status?: { error_code?: string | number; error_message?: string | null };
    data?: { n?: string; sym?: string; p?: string; mcap?: string };
  };
  if (!response.ok || Number(body.status?.error_code ?? 0) !== 0) {
    throw new Error(
      `CoinMarketCap DEX token lookup failed (${response.status}): ${body.status?.error_message ?? "no details"}`,
    );
  }
  const data = body.data;
  if (!data?.n || !data.sym) return null;
  return {
    name: data.n,
    symbol: data.sym,
    priceUsd: positiveNumber(data.p),
    marketCapUsd: positiveNumber(data.mcap),
  };
}

function positiveNumber(value: string | number | undefined): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
