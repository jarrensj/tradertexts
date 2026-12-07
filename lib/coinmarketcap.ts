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
