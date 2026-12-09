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

// TODO: Let people cancel their pending alerts by text ("cancel alerts"), as
// /alerts can.

/** Pending alerts one person can have at once, of both kinds together. */
export const MAX_PENDING_PER_HANDLE = 10;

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

// A target price: "50000", "$50,000", "2,000.50", "50k", "1.5m", with an
// optional k (thousand) or m (million) and an optional "usd". Two groups:
// the number, and the k or m.
const PRICE = String.raw`\$?(\d[\d,]*(?:\.\d+)?) ?([km])?(?: ?usd)?`;

// "alert btc 50000", "alert me when btc hits 50k", "alert if eth is at
// $2,000.50 usd": "alert", optional "me" and "when"/"if", a coin, an
// optional verb, and a price.
const ALERT_PATTERN = new RegExp(
  String.raw`^alert(?: me)?(?: (?:when|if))? \$?([a-z]+)(?: (?:hits|reaches|is at|is|at|gets to|goes to))? ${PRICE}$`,
);
const TARGET_PATTERN = new RegExp(`^${PRICE}$`);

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
  const targetUsd = targetFrom(match[2], match[3]);
  return targetUsd === null ? null : { kind: "price", coin, targetUsd };
}

/** The price a PRICE match names, in USD, if it's a positive number. */
function targetFrom(number: string, multiple: string | undefined): number | null {
  const multiplier = multiple === "k" ? 1e3 : multiple === "m" ? 1e6 : 1;
  const usd = Number(number.replace(/,/g, "")) * multiplier;
  return Number.isFinite(usd) && usd > 0 ? usd : null;
}

/**
 * A target price someone typed ("50,000", "50k", "$2,000.50"), read the same
 * way as in an alert text. Null if it isn't one.
 */
export function parseTargetUsd(input: string | null): number | null {
  const match = TARGET_PATTERN.exec(normalize(input));
  return match ? targetFrom(match[1], match[2]) : null;
}

/** A target price: whole dollars ("$50,000"), or with cents ("$2,000.50"). */
export function formatTarget(usd: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(usd) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(usd);
}

export type Direction = "above" | "below";

/**
 * An alert's kind and the columns only that kind has: a price target and
 * which side of the price it was on, or a percent and the price it's
 * measured from.
 */
type AlertTerms =
  | { kind: "price"; target_usd: number; direction: Direction }
  | { kind: "percent"; percent: number; baseline_usd: number };

/** An alert's condition as the texts about it word it: "above $50,000". */
export function alertCondition(direction: Direction, targetUsd: number): string {
  return `${direction} ${formatTarget(targetUsd)}`;
}

/** A percent alert's condition as the texts word it: "moves 5% from $91,234.50". */
function percentCondition(percent: number, baselineUsd: number): string {
  return `moves ${percent}% from ${USD.format(baselineUsd)}`;
}

/** Who's setting an alert, and where it texts them when it fires. */
type AlertOwner = {
  handle: string;
  /** Where to text when it fires. */
  conversationId: string;
  /**
   * Unique per alert, so a retried request doesn't set it twice: the
   * inbound text's id for text-set alerts.
   */
  sourceMessageId: string;
};

/** A new target-price alert, from a text or the website. */
export type NewPriceAlert = AlertOwner & { coin: Coin; targetUsd: number };

/** What trying to set or change an alert's target came to. */
export type TargetResult =
  | { status: "set"; direction: Direction; priceUsd: number }
  /** Already MAX_PENDING_PER_HANDLE alerts waiting. */
  | { status: "full" }
  /** The current price couldn't be fetched, so neither could a direction. */
  | { status: "no-price" }
  /** The price is at the target right now. */
  | { status: "at-target" };

/** Whether `handle` already has the most pending alerts allowed. */
async function hasMostAlerts(handle: string): Promise<boolean> {
  const { count, error } = await getDb()
    .from("price_alerts")
    .select("id", { count: "exact", head: true })
    .eq("handle", handle)
    .is("triggered_at", null);
  if (error) throw new Error(`Counting price alerts failed: ${error.message}`);
  return (count ?? 0) >= MAX_PENDING_PER_HANDLE;
}

/** The coin's price now, or null (logged) if it can't be fetched. */
async function priceForAlert(coin: Coin): Promise<number | null> {
  try {
    return await getUsdPrice(coin);
  } catch (error) {
    console.error(`Fetching the ${coin.symbol} price for an alert failed`, error);
    return null;
  }
}

/**
 * The current price, and which way it has to move to reach `targetUsd`:
 * "above" if the target is higher, "below" if lower. Or why there isn't a
 * direction.
 */
async function directionNow(coin: Coin, targetUsd: number): Promise<TargetResult> {
  const priceUsd = await priceForAlert(coin);
  if (priceUsd === null) return { status: "no-price" };
  if (priceUsd === targetUsd) return { status: "at-target" };
  return { status: "set", direction: targetUsd > priceUsd ? "above" : "below", priceUsd };
}

async function saveAlert(owner: AlertOwner, coin: Coin, terms: AlertTerms): Promise<void> {
  const { error } = await getDb().from("price_alerts").upsert(
    {
      source_message_id: owner.sourceMessageId,
      conversation_id: owner.conversationId,
      handle: owner.handle,
      coin_id: coin.id,
      coin_symbol: coin.symbol,
      ...terms,
    },
    { onConflict: "source_message_id", ignoreDuplicates: true },
  );
  if (error) throw new Error(`Saving a price alert failed: ${error.message}`);
}

/**
 * Sets a target-price alert unless the person already has the most
 * waiting. The direction comes from the current price. The text command
 * and the website both set them through this.
 */
export async function setPriceAlert(alert: NewPriceAlert): Promise<TargetResult> {
  if (await hasMostAlerts(alert.handle)) return { status: "full" };
  const result = await directionNow(alert.coin, alert.targetUsd);
  if (result.status !== "set") return result;
  await saveAlert(alert, alert.coin, {
    kind: "price",
    target_usd: alert.targetUsd,
    direction: result.direction,
  });
  return result;
}

const fullReply = () =>
  `You already have ${MAX_PENDING_PER_HANDLE} alerts waiting, the most at once. Wait for one to go off before setting another.`;
const noPriceReply = (coin: Coin) =>
  `Couldn't get the ${coin.name} price to set that alert. Try again in a minute.`;

/** The text confirming a target-price alert, or saying why it wasn't set. */
function priceAlertReply(coin: Coin, targetUsd: number, result: TargetResult): string {
  switch (result.status) {
    case "full":
      return fullReply();
    case "no-price":
      return noPriceReply(coin);
    case "at-target":
      return `${coin.name} (${coin.symbol}) is at ${formatTarget(targetUsd)} right now.`;
    case "set":
      return `Alert set: I'll text you when ${coin.symbol} is ${alertCondition(result.direction, targetUsd)}. It's ${USD.format(result.priceUsd)} now.`;
  }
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
  const owner: AlertOwner = {
    handle: text.from,
    conversationId: text.conversationId,
    sourceMessageId: text.messageId,
  };

  if (request.kind === "price") {
    const { targetUsd } = request;
    const result = await setPriceAlert({ ...owner, coin, targetUsd });
    await reply(priceAlertReply(coin, targetUsd, result));
    return true;
  }

  const { percent } = request;
  if (!(percent >= MIN_PERCENT && percent < MAX_PERCENT)) {
    await reply(
      `A percent alert needs a move of at least ${MIN_PERCENT}% and under ${MAX_PERCENT}%, like "alert ${coin.symbol.toLowerCase()} 5%".`,
    );
    return true;
  }
  if (await hasMostAlerts(text.from)) {
    await reply(fullReply());
    return true;
  }
  const price = await priceForAlert(coin);
  if (price === null) {
    await reply(noPriceReply(coin));
    return true;
  }

  await saveAlert(owner, coin, { kind: "percent", percent, baseline_usd: price });
  const above = price * (1 + percent / 100);
  const below = price * (1 - percent / 100);
  await reply(
    `Alert set: I'll text you when ${coin.symbol} ${percentCondition(percent, price)}, its price now (above ${USD.format(above)} or below ${USD.format(below)}).`,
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
 * What one check did. `optedOut` counts alerts that went off but weren't
 * sent because their person opted out.
 */
export type AlertCheck = { pending: number; fired: number; failed: number; optedOut: number };

/**
 * Checks every pending alert, of both kinds, against current prices (one
 * CoinMarketCap request, skipped when nothing is pending) and texts the
 * people whose alert went off. Each alert fires once: it's claimed by
 * stamping triggered_at before texting, so overlapping checks can't both
 * send it, and released again if the text fails so the next check retries.
 * An alert whose person opted out (texted STOP) isn't sent and stays
 * pending, so it can still go off after they text START.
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

  const coins = [...new Set(alerts.map((alert) => alert.coin_id))]
    .map(coinById)
    .filter((coin): coin is Coin => coin !== null);
  const prices = await getUsdPrices(coins);

  const due = alerts.flatMap((alert) => {
    const coin = coinById(alert.coin_id);
    const price = prices.get(alert.coin_id);
    if (!coin || price === undefined) return [];
    const message = firedText(alert, coin, price);
    return message ? [{ alert, price, message }] : [];
  });
  if (due.length === 0) return result;
  // Only looked up when something went off, so most checks skip it.
  const optedOut = await optedOutHandles(due.map(({ alert }) => alert.handle));

  for (const { alert, price, message } of due) {
    if (optedOut.has(optOutHandle(alert.handle))) {
      result.optedOut++;
      continue;
    }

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

// ---------- on the website (/alerts) ----------
//
// Every function here takes the logged-in handle and scopes its query to
// it, so an alert id from someone else matches nothing. They only touch
// target-price alerts (target_usd set); percent alerts are left alone.
// TODO: Show percent alerts on /alerts too, with delete, next to these.

/** A pending alert with a target price, as /alerts lists it. */
export type WebAlert = {
  id: number;
  coinSymbol: string;
  targetUsd: number;
  direction: Direction;
};

type WebAlertRow = {
  id: number;
  coin_id: number;
  coin_symbol: string;
  target_usd: number | string | null;
  direction: Direction | null;
};

function toWebAlert(row: WebAlertRow): WebAlert | null {
  if (row.target_usd === null || row.direction === null) return null;
  return {
    id: row.id,
    coinSymbol: row.coin_symbol,
    targetUsd: Number(row.target_usd),
    direction: row.direction,
  };
}

/** Someone's pending target-price alerts: by coin, then lowest target. */
export async function listWebAlerts(handle: string): Promise<WebAlert[]> {
  const { data, error } = await getDb()
    .from("price_alerts")
    .select("id, coin_id, coin_symbol, target_usd, direction")
    .eq("handle", handle)
    .is("triggered_at", null)
    .not("target_usd", "is", null)
    .order("coin_symbol")
    .order("target_usd")
    .order("id");
  if (error) throw new Error(`Loading price alerts failed: ${error.message}`);
  return (data as WebAlertRow[]).map(toWebAlert).filter((a) => a !== null);
}

/**
 * Changes a pending alert's target, with the direction worked out again
 * from the current price. "missing" when the handle has no such pending
 * alert (it went off, was deleted, or isn't theirs).
 */
export async function changeAlertTarget(
  handle: string,
  id: number,
  targetUsd: number,
): Promise<(TargetResult & { coin: Coin }) | { status: "missing" }> {
  const db = getDb();
  const { data: row, error: loadError } = await db
    .from("price_alerts")
    .select("id, coin_id, coin_symbol, target_usd, direction")
    .eq("id", id)
    .eq("handle", handle)
    .is("triggered_at", null)
    .not("target_usd", "is", null)
    .maybeSingle();
  if (loadError) throw new Error(`Loading a price alert failed: ${loadError.message}`);
  const coin = row ? coinById((row as WebAlertRow).coin_id) : null;
  if (!coin) return { status: "missing" };

  const result = await directionNow(coin, targetUsd);
  if (result.status !== "set") return { ...result, coin };

  const { data, error } = await db
    .from("price_alerts")
    .update({ target_usd: targetUsd, direction: result.direction })
    .eq("id", id)
    .eq("handle", handle)
    .is("triggered_at", null)
    .select("id");
  if (error) throw new Error(`Changing a price alert failed: ${error.message}`);
  // It went off, or was deleted, while the price was being fetched.
  if (data.length === 0) return { status: "missing" };
  return { ...result, coin };
}

/**
 * Deletes a pending alert, so it never fires. Returns it, or null when the
 * handle has no such pending alert. Alerts that already went off stay.
 */
export async function deleteWebAlert(
  handle: string,
  id: number,
): Promise<WebAlert | null> {
  const { data, error } = await getDb()
    .from("price_alerts")
    .delete()
    .eq("id", id)
    .eq("handle", handle)
    .is("triggered_at", null)
    .not("target_usd", "is", null)
    .select("id, coin_id, coin_symbol, target_usd, direction");
  if (error) throw new Error(`Deleting a price alert failed: ${error.message}`);
  const [row] = data as WebAlertRow[];
  return row ? toWebAlert(row) : null;
}
