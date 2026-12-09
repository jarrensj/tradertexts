import "server-only";

// Robinhood's Stock Token APIs (read-only, no key; 60 requests a second) and
// Robinhood Chain's public RPC, for Robinhood stock tokens. Docs:
// https://docs.robinhood.com/chain/stock-token-apis
const API_URL = "https://api.robinhood.com/rhj";
const RPC_URL = "https://rpc.mainnet.chain.robinhood.com";
const ROBINHOOD_CHAIN_ID = 4663;
// ERC-20 function selectors for eth_call.
const TOTAL_SUPPLY = "0x18160ddd";
const DECIMALS = "0x313ce567";

/** A Robinhood stock token's market data. Numbers are USD; null when unknown. */
export type RobinhoodToken = {
  name: string;
  symbol: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
};

type Asset = {
  tokenSymbol: string;
  tokenName: string;
  deployments: { contractAddress: string; chainId: number }[];
  /** Shares per token, as an 18-decimal string. */
  currentMultiplier: string;
};

type Quote = {
  tokenSymbol: string;
  /** The underlying share's bid and ask, not multiplier-adjusted. */
  bid: string;
  ask: string;
  isTradingHalt?: boolean;
};

/**
 * A Robinhood stock token's market data, by contract address on Robinhood
 * Chain. Its price is the underlying share's mid price times the token's
 * multiplier (shares per token); its market cap is that price times the
 * token's onchain total supply. Null when the address isn't a Robinhood
 * stock token. Throws if a request fails.
 */
export async function getRobinhoodToken(
  address: string,
): Promise<RobinhoodToken | null> {
  const { assets } = await getJson<{ assets?: Asset[] }>(`${API_URL}/assets`);
  const asset = assets?.find((candidate) =>
    candidate.deployments.some(
      (deployment) =>
        deployment.chainId === ROBINHOOD_CHAIN_ID &&
        deployment.contractAddress.toLowerCase() === address.toLowerCase(),
    ),
  );
  if (!asset) return null;

  const [{ quotes }, supply] = await Promise.all([
    getJson<{ quotes?: Quote[] }>(
      `${API_URL}/prices/${encodeURIComponent(asset.tokenSymbol)}`,
    ),
    totalSupply(address),
  ]);
  const quote = quotes?.find((entry) => entry.tokenSymbol === asset.tokenSymbol);
  const priceUsd = quote ? tokenPrice(quote, asset.currentMultiplier) : null;
  const marketCapUsd = priceUsd !== null ? supply * priceUsd : null;
  return {
    name: asset.tokenName,
    symbol: asset.tokenSymbol,
    priceUsd,
    marketCapUsd: marketCapUsd !== null && marketCapUsd > 0 ? marketCapUsd : null,
  };
}

/** One token's price: the share's mid price times shares per token. */
function tokenPrice(quote: Quote, multiplier: string): number | null {
  if (quote.isTradingHalt) return null;
  const bid = Number(quote.bid);
  const ask = Number(quote.ask);
  const sharesPerToken = Number(multiplier);
  if (![bid, ask, sharesPerToken].every((n) => Number.isFinite(n) && n > 0)) {
    return null;
  }
  return ((bid + ask) / 2) * sharesPerToken;
}

/** The token's total supply in whole tokens, read onchain. */
async function totalSupply(address: string): Promise<number> {
  const [rawSupply, decimals] = await Promise.all([
    ethCall(address, TOTAL_SUPPLY),
    ethCall(address, DECIMALS),
  ]);
  const unit = BigInt(10) ** decimals;
  // Split into whole and fractional parts so no precision is lost before
  // the final conversion to a JS number.
  return Number(rawSupply / unit) + Number(rawSupply % unit) / Number(unit);
}

/** Calls a contract's view function with no arguments; returns the uint256. */
async function ethCall(to: string, data: string): Promise<bigint> {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
  });
  if (!response.ok) {
    throw new Error(`Robinhood Chain RPC call failed (${response.status})`);
  }
  const body = (await response.json()) as {
    result?: string;
    error?: { message?: string };
  };
  if (!body.result || !/^0x[0-9a-f]+$/i.test(body.result)) {
    throw new Error(
      `Robinhood Chain RPC call failed: ${body.error?.message ?? "no result"}`,
    );
  }
  return BigInt(body.result);
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`Robinhood Stock Token API request failed (${response.status})`);
  }
  return (await response.json()) as T;
}
