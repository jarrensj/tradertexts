import "server-only";

// CoinMarketCap's API, for crypto prices. Docs: https://coinmarketcap.com/api/
const API_URL = "https://pro-api.coinmarketcap.com";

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

/** The coin's latest USD price. Costs one API credit. */
export async function getUsdPrice(coin: Coin): Promise<number> {
  const prices = await getUsdPrices([coin]);
  return prices.get(coin.id)!;
}

/**
 * The latest USD price of each coin, by id, in one request: one API credit
 * however many coins are asked for. Throws unless every coin has a price.
 */
export async function getUsdPrices(coins: Coin[]): Promise<Map<number, number>> {
  const quotes = await getUsdQuotes(coins);
  return new Map([...quotes].map(([id, quote]) => [id, quote.price]));
}

/** A period CoinMarketCap reports price changes over. */
export type ChangePeriod = "24h" | "30d";

/**
 * Price changes by period, in percent as CoinMarketCap reports them (2.3
 * means +2.3%). A period it didn't report is left out.
 */
export type PercentChanges = Partial<Record<ChangePeriod, number>>;

/** A coin's latest USD price and its recent changes. */
export type UsdQuote = { price: number; percentChanges: PercentChanges };

/**
 * The latest USD quote of each coin, by id: the same single request (and
 * credit) as getUsdPrices, with the 24-hour and 30-day changes the response
 * already carries. Throws unless every coin has a price.
 */
export async function getUsdQuotes(coins: Coin[]): Promise<Map<number, UsdQuote>> {
  const apiKey = process.env.COINMARKETCAP_API_KEY;
  if (!apiKey) throw new Error("COINMARKETCAP_API_KEY is not set");
  const ids = [...new Set(coins.map((coin) => coin.id))];

  const response = await fetch(
    `${API_URL}/v2/cryptocurrency/quotes/latest?id=${ids.join(",")}&convert=USD`,
    { headers: { "X-CMC_PRO_API_KEY": apiKey, Accept: "application/json" } },
  );
  // Responses carry { status: { error_code, error_message }, data: { [id]: … } }.
  const body = (await response.json()) as {
    status?: { error_code?: number; error_message?: string | null };
    data?: Record<
      string,
      {
        quote?: {
          USD?: {
            price?: number;
            percent_change_24h?: number | null;
            percent_change_30d?: number | null;
          };
        };
      }
    >;
  };
  const quotes = new Map<number, UsdQuote>();
  for (const id of ids) {
    const usd = body.data?.[id]?.quote?.USD;
    if (typeof usd?.price !== "number") continue;
    quotes.set(id, {
      price: usd.price,
      percentChanges: percentChanges({
        "24h": usd.percent_change_24h,
        "30d": usd.percent_change_30d,
      }),
    });
  }
  if (!response.ok || body.status?.error_code || quotes.size !== ids.length) {
    throw new Error(
      `CoinMarketCap quote for ${ids.join(",")} failed (${response.status}): ${body.status?.error_message ?? "missing prices"}`,
    );
  }
  return quotes;
}

/** The changes that are real numbers; null, missing or junk ones are left out. */
function percentChanges(
  values: Record<ChangePeriod, number | string | null | undefined>,
): PercentChanges {
  const changes: PercentChanges = {};
  for (const [period, value] of Object.entries(values) as [ChangePeriod, unknown][]) {
    const number =
      typeof value === "number"
        ? value
        : typeof value === "string" && value.trim()
          ? Number(value)
          : NaN;
    if (Number.isFinite(number)) changes[period] = number;
  }
  return changes;
}

/** A DEX-traded token's market data. Numbers are USD; null when unknown. */
export type DexToken = {
  name: string;
  symbol: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  /** Price changes CoinMarketCap reported for the token, if any. */
  percentChanges?: PercentChanges;
};

/**
 * A token's market data from CoinMarketCap's DEX API, by contract address on
 * a platform (e.g. "robinhood" for Robinhood Chain). Null when CoinMarketCap
 * has no data for the address (that lookup costs no credit); one API credit
 * otherwise. Throws if the request fails.
 */
export async function getDexToken(
  platform: string,
  address: string,
): Promise<DexToken | null> {
  const apiKey = process.env.COINMARKETCAP_API_KEY;
  if (!apiKey) throw new Error("COINMARKETCAP_API_KEY is not set");

  const params = new URLSearchParams({ platform, address });
  const response = await fetch(`${API_URL}/v1/dex/token?${params}`, {
    headers: { "X-CMC_PRO_API_KEY": apiKey, Accept: "application/json" },
  });
  // { status: { error_code: "0", ... }, data: { n, sym, p, mcap, sts, ... } },
  // with an empty data object for addresses it doesn't know. Numbers are
  // strings. sts holds stats by period ("tp": "1h", "24h", "7d", ...), each
  // with "pc", the price change in percent (5.23 means +5.23%).
  const body = (await response.json()) as {
    status?: { error_code?: string | number; error_message?: string | null };
    data?: {
      n?: string;
      sym?: string;
      p?: string;
      mcap?: string;
      sts?: { tp?: string; pc?: number | string | null }[];
    };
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
    // Its docs list 1h, 24h and 7d stats; a 30d one is used if it's there.
    percentChanges: percentChanges({
      "24h": data.sts?.find((stat) => stat.tp === "24h")?.pc,
      "30d": data.sts?.find((stat) => stat.tp === "30d")?.pc,
    }),
  };
}

function positiveNumber(value: string | number | undefined): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
