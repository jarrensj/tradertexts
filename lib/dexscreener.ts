import "server-only";

// DexScreener's public API (no key; 300 requests a minute), for tokens
// trading in DEX pools. Docs: https://docs.dexscreener.com/api/reference
const API_URL = "https://api.dexscreener.com";

/** A token's market data from its most liquid DexScreener pool. */
export type DexScreenerToken = {
  name: string;
  symbol: string;
  priceUsd: number | null;
  /** DexScreener's market cap, or null when it only has FDV. */
  marketCapUsd: number | null;
  fdvUsd: number | null;
};

type Pair = {
  baseToken: { address: string; name: string; symbol: string };
  priceUsd?: string;
  marketCap?: number;
  fdv?: number;
  liquidity?: { usd?: number };
};

/**
 * A token's market data on a chain (e.g. "robinhood"), from the most liquid
 * pool where it's the base token. Null when it has no pools, which is also
 * what DexScreener returns for addresses that aren't tokens.
 */
export async function getDexScreenerToken(
  chainId: string,
  address: string,
): Promise<DexScreenerToken | null> {
  const response = await fetch(
    `${API_URL}/tokens/v1/${encodeURIComponent(chainId)}/${encodeURIComponent(address)}`,
    { headers: { Accept: "application/json" } },
  );
  if (!response.ok) {
    throw new Error(`DexScreener token lookup failed (${response.status})`);
  }
  const pairs = (await response.json()) as Pair[];
  // Pools where the token is only the quote side report the other token's
  // numbers, so keep the ones where it's the base token.
  const best = pairs
    .filter((pair) => pair.baseToken.address.toLowerCase() === address.toLowerCase())
    .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  if (!best) return null;

  const number = (value: string | number | undefined) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };
  return {
    name: best.baseToken.name,
    symbol: best.baseToken.symbol,
    priceUsd: number(best.priceUsd),
    marketCapUsd: number(best.marketCap),
    fdvUsd: number(best.fdv),
  };
}
