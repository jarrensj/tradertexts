import "server-only";

import {
  coinById,
  coinNamed,
  getUsdPrice,
  getUsdPrices,
  type Coin,
} from "./coinmarketcap";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";
import { USD } from "./price-commands";
import { getDb } from "./supabase";

// TODO: Let people list ("alerts") and cancel ("cancel alerts") their pending
// alerts, and clear them when someone texts STOP.

/** Pending alerts one person can have at once. */
const MAX_PENDING_PER_HANDLE = 10;

// "alert btc 50000", "alert me when btc hits 50k", "alert if eth is at
// $2,000.50 usd": "alert", optional "me" and "when"/"if", a coin, an
// optional verb, and a price with an optional k (thousand) or m (million)
// and an optional "usd".
const ALERT_PATTERN =
  /^alert(?: me)?(?: (?:when|if))? \$?([a-z]+)(?: (?:hits|reaches|is at|is|at|gets to|goes to))? \$?(\d[\d,]*(?:\.\d+)?) ?([km])?(?: ?usd)?$/;

/** A price alert someone asked for in a text. */
export type AlertRequest = { coin: Coin; targetUsd: number };

/** The alert a text asks for, if it's an alert command for a known coin. */
export function alertCommand(text: string | null): AlertRequest | null {
  const normalized = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "");
  const match = ALERT_PATTERN.exec(normalized);
  if (!match) return null;
  const coin = coinNamed(match[1]);
  if (!coin) return null;

  const multiplier = match[3] === "k" ? 1e3 : match[3] === "m" ? 1e6 : 1;
  const targetUsd = Number(match[2].replace(/,/g, "")) * multiplier;
  if (!Number.isFinite(targetUsd) || targetUsd <= 0) return null;
  return { coin, targetUsd };
}

const TARGET_USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/**
 * Sets a price alert if a newly received text is an alert command, and
 * confirms it with the current price. Returns whether it was one.
 */
export async function answerAlertCommand(text: NewInboundText): Promise<boolean> {
  const request = alertCommand(text.body);
  if (!request) return false;
  const { coin, targetUsd } = request;
  const reply = (body: string) =>
    replyInConversation({
      conversationId: text.conversationId,
      text: body,
      // One reply per inbound text, even if this runs twice.
      idempotencyKey: `alert-set-${text.messageId}`,
    });

  const db = getDb();
  const { count, error: countError } = await db
    .from("price_alerts")
    .select("id", { count: "exact", head: true })
    .eq("handle", text.from)
    .is("triggered_at", null);
  if (countError) throw new Error(`Counting price alerts failed: ${countError.message}`);
  if ((count ?? 0) >= MAX_PENDING_PER_HANDLE) {
    await reply(
      `You already have ${MAX_PENDING_PER_HANDLE} alerts waiting, the most at once. Wait for one to go off before setting another.`,
    );
    return true;
  }

  let price: number;
  try {
    price = await getUsdPrice(coin);
  } catch (error) {
    console.error(`Fetching the ${coin.symbol} price for an alert failed`, error);
    await reply(
      `Couldn't get the ${coin.name} price to set that alert. Try again in a minute.`,
    );
    return true;
  }

  const target = TARGET_USD.format(targetUsd);
  if (price === targetUsd) {
    await reply(`${coin.name} (${coin.symbol}) is at ${target} right now.`);
    return true;
  }
  const direction = targetUsd > price ? "above" : "below";

  const { error } = await db.from("price_alerts").upsert(
    {
      source_message_id: text.messageId,
      conversation_id: text.conversationId,
      handle: text.from,
      coin_id: coin.id,
      coin_symbol: coin.symbol,
      target_usd: targetUsd,
      direction,
    },
    { onConflict: "source_message_id", ignoreDuplicates: true },
  );
  if (error) throw new Error(`Saving a price alert failed: ${error.message}`);

  await reply(
    `Alert set: I'll text you when ${coin.symbol} ${direction === "above" ? "rises" : "falls"} to ${target}. It's ${USD.format(price)} now.`,
  );
  return true;
}

type PendingAlert = {
  id: number;
  conversation_id: string;
  coin_id: number;
  target_usd: number;
  direction: "above" | "below";
};

/** What one check did. */
export type AlertCheck = { pending: number; fired: number; failed: number };

/**
 * Checks every pending alert against current prices (one CoinMarketCap
 * request, skipped when nothing is pending) and texts the people whose
 * target was reached. Each alert fires once: it's claimed by stamping
 * triggered_at before texting, so overlapping checks can't both send it, and
 * released again if the text fails so the next check retries.
 */
export async function checkPriceAlerts(): Promise<AlertCheck> {
  const db = getDb();
  const { data, error } = await db
    .from("price_alerts")
    .select("id, conversation_id, coin_id, target_usd, direction")
    .is("triggered_at", null)
    .limit(1000);
  if (error) throw new Error(`Loading price alerts failed: ${error.message}`);
  const alerts = data as PendingAlert[];
  const result: AlertCheck = { pending: alerts.length, fired: 0, failed: 0 };
  if (alerts.length === 0) return result;

  const coins = [...new Set(alerts.map((alert) => alert.coin_id))]
    .map(coinById)
    .filter((coin): coin is Coin => coin !== null);
  const prices = await getUsdPrices(coins);

  for (const alert of alerts) {
    const coin = coinById(alert.coin_id);
    const price = prices.get(alert.coin_id);
    if (!coin || price === undefined) continue;
    const target = Number(alert.target_usd);
    const reached = alert.direction === "above" ? price >= target : price <= target;
    if (!reached) continue;

    const { data: claimed, error: claimError } = await db
      .from("price_alerts")
      .update({ triggered_at: new Date().toISOString(), triggered_price_usd: price })
      .eq("id", alert.id)
      .is("triggered_at", null)
      .select("id");
    if (claimError) throw new Error(`Claiming a price alert failed: ${claimError.message}`);
    // Another check got to it first.
    if (claimed.length === 0) continue;

    try {
      await replyInConversation({
        conversationId: alert.conversation_id,
        text: `${coin.symbol} alert: ${coin.name} is ${USD.format(price)}, ${alert.direction === "above" ? "up" : "down"} to your ${TARGET_USD.format(target)} target.`,
        idempotencyKey: `alert-fired-${alert.id}`,
      });
      result.fired++;
    } catch (sendError) {
      console.error(`Texting price alert ${alert.id} failed`, sendError);
      result.failed++;
      await db
        .from("price_alerts")
        .update({ triggered_at: null, triggered_price_usd: null })
        .eq("id", alert.id);
    }
  }
  return result;
}
