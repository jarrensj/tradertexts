import "server-only";

import { cacheLife } from "next/cache";
import {
  BITCOIN,
  ETHEREUM,
  getDexToken,
  getUsdPrice,
  type Coin,
} from "@/lib/coinmarketcap";
import { priceText } from "@/lib/price-commands";
import { tokenText } from "@/lib/token-commands";

/** A message in the demo. `sample` marks a reply with stand-in numbers. */
export type DemoMessage = { from: "me" | "them"; text: string; sample?: boolean };

// NVIDIA's Robinhood stock token contract, a public address.
const NVDA_TOKEN = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC";

/**
 * The landing page's sample conversation, started by the person texting.
 * The replies come from live prices, worded by the same code that answers
 * real texts, so the demo stays current. Cached for an hour, which costs a
 * few CoinMarketCap credits per refresh.
 *
 * When a lookup fails (or there's no API key, as in local development),
 * that reply uses stand-in numbers and is marked as a sample, and the
 * result is cached for only a minute so it tries again soon.
 */
export async function demoThread(): Promise<DemoMessage[]> {
  "use cache";
  const exchanges = await Promise.all([
    exchange("btc", () => coinReply(BITCOIN), () => priceText(BITCOIN, 90_000)),
    exchange("eth", () => coinReply(ETHEREUM), () => priceText(ETHEREUM, 3_000)),
    exchange(
      NVDA_TOKEN,
      async () => {
        const token = await getDexToken("robinhood", NVDA_TOKEN);
        if (!token) throw new Error("No market data");
        return tokenText(token);
      },
      () =>
        tokenText({
          name: "NVIDIA • Robinhood Token",
          symbol: "NVDA",
          marketCapUsd: 20_000_000,
          priceUsd: 180,
        }),
    ),
  ]);
  const messages = exchanges.flat();
  if (messages.some((message) => message.sample)) cacheLife("minutes");
  else cacheLife("hours");
  return messages;
}

async function coinReply(coin: Coin): Promise<string> {
  return priceText(coin, await getUsdPrice(coin));
}

/** A text and its reply: the live one, or a sample if that fails. */
async function exchange(
  text: string,
  reply: () => Promise<string>,
  sample: () => string,
): Promise<DemoMessage[]> {
  const mine: DemoMessage = { from: "me", text };
  try {
    return [mine, { from: "them", text: await reply() }];
  } catch (error) {
    console.error(`The landing page's reply to "${text}" failed`, error);
    return [mine, { from: "them", text: sample(), sample: true }];
  }
}
