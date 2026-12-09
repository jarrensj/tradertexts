import "server-only";

import {
  coinById,
  coinNamed,
  getUsdPrice,
  getUsdPrices,
  type Coin,
} from "./coinmarketcap";
import type { NewInboundText } from "./inbound-texts";
import { isOptedOutError, replyInConversation } from "./msgbubbles";
import { optedOutHandles, optOutHandle } from "./opt-outs";
import { USD } from "./price-commands";
import { getDb } from "./supabase";

// TODO: Let people cancel ("cancel alerts") their pending alerts.

/** Pending alerts one person can have at once, of both kinds together. */
const MAX_PENDING_PER_HANDLE = 10;

// A percent alert's move: at least this, and under 100 (a 100% fall is $0).
// Smaller moves would go off on about the next check.
const MIN_PERCENT = 0.1;
const MAX_PERCENT = 100;

/**
 * A text as the alert commands read it: lowercase, single spaces, no
 * end punctuation.
 */
function normalize(text: string | null): string {
  return (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "");
}

// "alert btc 50000", "alert me when btc hits 50k", "alert if eth is at
// $2,000.50 usd": "alert", optional "me" and "when"/"if", a coin, an
// optional verb, and a price with an optional k (thousand) or m (million)
// and an optional "usd".
const ALERT_PATTERN =
  /^alert(?: me)?(?: (?:when|if))? \$?([a-z]+)(?: (?:hits|reaches|is at|is|at|gets to|goes to))? \$?(\d[\d,]*(?:\.\d+)?) ?([km])?(?: ?usd)?$/;

// "alert btc 5%", "alert me when btc moves 5%", "alert if eth moves by 10 %":
// the same start as above, an optional "moves" or "changes" (and "by"), and
// a percent. A minus sign is let through so the reply can say why it's
// refused.
const PERCENT_ALERT_PATTERN =
  /^alert(?: me)?(?: (?:when|if))? \$?([a-z]+)(?: (?:moves|changes)(?: by)?)? (-?\d*\.?\d+) ?%$/;

/**
 * An alert someone asked for in a text: a price target, or a move of some
 * percent either way from the price now.
 */
export type AlertRequest =
  | { kind: "price"; coin: Coin; targetUsd: number }
  | { kind: "percent"; coin: Coin; percent: number };

/**
 * The alert a text asks for, if it's an alert command for a known coin. A
 * percent isn't range-checked here, so the reply can say why one is refused.
 */
export function alertCommand(text: string | null): AlertRequest | null {
  const normalized = normalize(text);
  const percentMatch = PERCENT_ALERT_PATTERN.exec(normalized);
  if (percentMatch) {
    const coin = coinNamed(percentMatch[1]);
    if (!coin) return null;
    return { kind: "percent", coin, percent: Number(percentMatch[2]) };
  }

  const match = ALERT_PATTERN.exec(normalized);
  if (!match) return null;
  const coin = coinNamed(match[1]);
  if (!coin) return null;

  const multiplier = match[3] === "k" ? 1e3 : match[3] === "m" ? 1e6 : 1;
  const targetUsd = Number(match[2].replace(/,/g, "")) * multiplier;
  if (!Number.isFinite(targetUsd) || targetUsd <= 0) return null;
  return { kind: "price", coin, targetUsd };
}

/** A target price: whole dollars ("$50,000"), or with cents ("$2,000.50"). */
function formatTarget(usd: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(usd) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(usd);
}

type Direction = "above" | "below";

/**
 * An alert's kind and the columns only that kind has: a price target and
 * which side of the price it was on, or a percent and the price it's
 * measured from.
 */
type AlertTerms =
  | { kind: "price"; target_usd: number; direction: Direction }
  | { kind: "percent"; percent: number; baseline_usd: number };

/** An alert's condition as the texts about it word it: "above $50,000". */
function alertCondition(direction: Direction, targetUsd: number): string {
  return `${direction} ${formatTarget(targetUsd)}`;
}

/** A percent alert's condition as the texts word it: "moves 5% from $91,234.50". */
function percentCondition(percent: number, baselineUsd: number): string {
  return `moves ${percent}% from ${USD.format(baselineUsd)}`;
}

/**
 * Sets a price or percent alert if a newly received text is an alert
 * command, and confirms it with the current price. Returns whether it was
 * one.
 */
export async function answerAlertCommand(text: NewInboundText): Promise<boolean> {
  const request = alertCommand(text.body);
  if (!request) return false;
  const { coin } = request;
  const reply = (body: string) =>
    replyInConversation({
      conversationId: text.conversationId,
      to: text.from,
      text: body,
      // One reply per inbound text, even if this runs twice.
      idempotencyKey: `alert-set-${text.messageId}`,
    });

  if (
    request.kind === "percent" &&
    !(request.percent >= MIN_PERCENT && request.percent < MAX_PERCENT)
  ) {
    await reply(
      `A percent alert needs a move of at least ${MIN_PERCENT}% and under ${MAX_PERCENT}%, like "alert ${coin.symbol.toLowerCase()} 5%".`,
    );
    return true;
  }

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

  const save = async (terms: AlertTerms) => {
    const { error } = await db.from("price_alerts").upsert(
      {
        source_message_id: text.messageId,
        conversation_id: text.conversationId,
        handle: text.from,
        coin_id: coin.id,
        coin_symbol: coin.symbol,
        ...terms,
      },
      { onConflict: "source_message_id", ignoreDuplicates: true },
    );
    if (error) throw new Error(`Saving a price alert failed: ${error.message}`);
  };

  if (request.kind === "percent") {
    const { percent } = request;
    await save({ kind: "percent", percent, baseline_usd: price });
    const above = price * (1 + percent / 100);
    const below = price * (1 - percent / 100);
    await reply(
      `Alert set: I'll text you when ${coin.symbol} ${percentCondition(percent, price)}, its price now (above ${USD.format(above)} or below ${USD.format(below)}).`,
    );
    return true;
  }

  const { targetUsd } = request;
  const target = formatTarget(targetUsd);
  if (price === targetUsd) {
    await reply(`${coin.name} (${coin.symbol}) is at ${target} right now.`);
    return true;
  }
  const direction = targetUsd > price ? "above" : "below";
  await save({ kind: "price", target_usd: targetUsd, direction });

  await reply(
    `Alert set: I'll text you when ${coin.symbol} is ${alertCondition(direction, targetUsd)}. It's ${USD.format(price)} now.`,
  );
  return true;
}

// "alerts", "my alerts", "list alerts", "show me my alerts", "my pending
// alerts": an optional verb (and "me"), an optional "my", an optional
// "pending" or "price", then "alerts".
const LIST_ALERTS_PATTERN =
  /^(?:(?:list|show|see|view|check|get)(?: me)? )?(?:my )?(?:(?:pending|price) )?alerts$/;

/** Whether a text asks to see the sender's pending alerts. */
export function listAlertsCommand(text: string | null): boolean {
  return LIST_ALERTS_PATTERN.test(normalize(text));
}

/** A pending alert, as the list reply needs it. */
type ListedAlert = AlertTerms & { coin_symbol: string };

/** A pending alert as the list words it: "BTC above $50,000". */
function listedAlertLine(alert: ListedAlert): string {
  const condition =
    alert.kind === "percent"
      ? percentCondition(Number(alert.percent), Number(alert.baseline_usd))
      : alertCondition(alert.direction, Number(alert.target_usd));
  return `- ${alert.coin_symbol} ${condition}`;
}

/** The reply listing someone's pending alerts, or saying there are none. */
export function listAlertsReply(alerts: ListedAlert[]): string {
  if (alerts.length === 0) {
    return `You have no alerts waiting. To set one, text something like "alert btc 50000".`;
  }
  const lines = alerts.map(listedAlertLine);
  const count = alerts.length === 1 ? "1 alert" : `${alerts.length} alerts`;
  return [`You have ${count} waiting:`, ...lines].join("\n");
}

/**
 * Replies with the sender's pending alerts if a newly received text asks
 * for them. Only alerts set by the same handle are listed, the same
 * scoping as the per-person cap. Returns whether it was a list command.
 */
export async function answerListAlertsCommand(text: NewInboundText): Promise<boolean> {
  if (!listAlertsCommand(text.body)) return false;

  const { data, error } = await getDb()
    .from("price_alerts")
    .select("kind, coin_symbol, target_usd, direction, percent, baseline_usd")
    .eq("handle", text.from)
    .is("triggered_at", null)
    // By coin, then lowest target first, then percent alerts (no target;
    // nulls sort last) smallest move first.
    .order("coin_symbol")
    .order("target_usd")
    .order("percent")
    .order("id");
  if (error) throw new Error(`Loading price alerts failed: ${error.message}`);

  await replyInConversation({
    conversationId: text.conversationId,
    to: text.from,
    text: listAlertsReply(data as ListedAlert[]),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `alert-list-${text.messageId}`,
  });
  return true;
}

type PendingAlert = AlertTerms & {
  id: number;
  conversation_id: string;
  handle: string;
  coin_id: number;
};

/** A move as the fired text words it, to one decimal: "5.1%". */
const MOVE = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

/**
 * The text an alert sends at this price, or null if the price doesn't set
 * it off. A price alert goes off when the price reaches its target, and a
 * percent alert when |price - baseline| / baseline is at least its percent.
 */
function firedText(alert: PendingAlert, coin: Coin, price: number): string | null {
  const now = `${coin.symbol} alert: ${coin.name} is ${USD.format(price)}`;
  if (alert.kind === "percent") {
    const baseline = Number(alert.baseline_usd);
    const move = (price - baseline) / baseline;
    if (Math.abs(move) < Number(alert.percent) / 100) return null;
    return `${now}, ${move > 0 ? "up" : "down"} ${MOVE.format(Math.abs(move))} from ${USD.format(baseline)}.`;
  }
  const target = Number(alert.target_usd);
  const reached = alert.direction === "above" ? price >= target : price <= target;
  if (!reached) return null;
  return `${now}, ${alert.direction} your ${formatTarget(target)} target.`;
}

/**
 * What one check did. `optedOut` counts alerts skipped because their person
 * opted out: not checked at all, or went off but msgbubbles refused the text.
 */
export type AlertCheck = { pending: number; fired: number; failed: number; optedOut: number };

/**
 * Checks every pending alert, of both kinds, against current prices and
 * texts the people whose alert went off. The prices are the shared lookup
 * texts use too (getUsdPrices), so they can be up to a minute old, and it's
 * skipped when no alert is left to check. Each alert fires once: it's
 * claimed by stamping triggered_at before texting, so overlapping checks
 * can't both send it, and released again if the text fails so the next
 * check retries. An alert whose person opted out (texted STOP) isn't
 * checked and stays pending, so it can still go off after they text START.
 */
export async function checkPriceAlerts(): Promise<AlertCheck> {
  const db = getDb();
  const { data, error } = await db
    .from("price_alerts")
    .select(
      "id, conversation_id, handle, coin_id, kind, target_usd, direction, percent, baseline_usd",
    )
    .is("triggered_at", null)
    .limit(1000);
  if (error) throw new Error(`Loading price alerts failed: ${error.message}`);
  const alerts = data as PendingAlert[];
  const result: AlertCheck = { pending: alerts.length, fired: 0, failed: 0, optedOut: 0 };
  if (alerts.length === 0) return result;

  // Opted-out people's alerts are left out before prices are looked up, so
  // alerts held for them don't keep spending CoinMarketCap credits.
  const optedOut = await optedOutHandles(alerts.map((alert) => alert.handle));
  const checked = alerts.filter((alert) => !optedOut.has(optOutHandle(alert.handle)));
  result.optedOut = alerts.length - checked.length;

  const coins = [...new Set(checked.map((alert) => alert.coin_id))]
    .map(coinById)
    .filter((coin): coin is Coin => coin !== null);
  if (coins.length === 0) return result;
  // A coin without a price is skipped this time; the rest are still checked.
  const prices = await getUsdPrices(coins);

  const due = checked.flatMap((alert) => {
    const coin = coinById(alert.coin_id);
    const price = prices.get(alert.coin_id);
    if (!coin || price === undefined) return [];
    const message = firedText(alert, coin, price);
    return message ? [{ alert, price, message }] : [];
  });

  for (const { alert, price, message } of due) {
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
        to: alert.handle,
        text: message,
        idempotencyKey: `alert-fired-${alert.id}`,
      });
      result.fired++;
    } catch (sendError) {
      // They opted out since the lookup above (or msgbubbles refused it on a
      // shared number). Released like a failure, so it stays pending.
      if (isOptedOutError(sendError)) {
        result.optedOut++;
      } else {
        console.error(`Texting price alert ${alert.id} failed`, sendError);
        result.failed++;
      }
      await db
        .from("price_alerts")
        .update({ triggered_at: null, triggered_price_usd: null })
        .eq("id", alert.id);
    }
  }
  return result;
}
