import "server-only";

// CoinMarketCap's API, for crypto prices. Docs: https://coinmarketcap.com/api/
const API_URL = "https://pro-api.coinmarketcap.com";

/** A coin, by CoinMarketCap id (ids are stable; symbols can be shared). */
export type Coin = { id: number; symbol: string; name: string };

export const BITCOIN: Coin = { id: 1, symbol: "BTC", name: "Bitcoin" };
export const ETHEREUM: Coin = { id: 1027, symbol: "ETH", name: "Ethereum" };

/** The coin's latest USD price. Each call costs one API credit. */
export async function getUsdPrice(coin: Coin): Promise<number> {
  const apiKey = process.env.COINMARKETCAP_API_KEY;
  if (!apiKey) throw new Error("COINMARKETCAP_API_KEY is not set");

  const response = await fetch(
    `${API_URL}/v2/cryptocurrency/quotes/latest?id=${coin.id}&convert=USD`,
    { headers: { "X-CMC_PRO_API_KEY": apiKey, Accept: "application/json" } },
  );
  // Responses carry { status: { error_code, error_message }, data: { [id]: … } }.
  const body = (await response.json()) as {
    status?: { error_code?: number; error_message?: string | null };
    data?: Record<string, { quote?: { USD?: { price?: number } } }>;
  };
  const price = body.data?.[coin.id]?.quote?.USD?.price;
  if (!response.ok || body.status?.error_code || typeof price !== "number") {
    throw new Error(
      `CoinMarketCap ${coin.symbol} quote failed (${response.status}): ${body.status?.error_message ?? "no price"}`,
    );
  }
  return price;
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
