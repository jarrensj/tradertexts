import "server-only";

import { getUsdPrice } from "./coinmarketcap";
import { isGroupSlug } from "./group-slugs";
import { groupsLink } from "./group-texts";
import { activeRole, groupToAlert, textGroup, usernamesOf, type AlertingGroup } from "./groups";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";
import {
  alertCommand,
  alertCondition,
  alertSummary,
  formatTarget,
  MAX_PENDING_PER_HANDLE,
  MAX_PERCENT,
  MIN_PERCENT,
  percentCondition,
  type AlertRequest,
  type AlertTerms,
} from "./price-alerts";
import { USD } from "./price-commands";
import { getUsername } from "./profiles";
import { getDb } from "./supabase";

// Group alerts: an owner or admin texts "alert degens btc 100000" (or
// "alert degens btc 5%"), everyone in the group gets a heads-up, and when
// it goes off the cron check texts everyone in it then. Each text goes to
// each person on their own and starts with the group's name and the
// setter's username: "degens · @whale …".

/** A group alert someone asked for: the group's name and the alert. */
export type GroupAlertRequest = { slug: string; request: AlertRequest };

// "alert degens btc 100000": "alert", the group's name, and then anything a
// personal alert takes after "alert" ("btc 50k", "me when btc hits 50k",
// "btc 5%"). Group names can't be coins or "me", "when" or "if", so no text
// is both a personal and a group alert.
const GROUP_ALERT_PATTERN = /^alert (\S+) (.+)$/;

/** The group alert a text asks for, if it's one: a possible group name and a valid alert. */
export function groupAlertCommand(text: string | null): GroupAlertRequest | null {
  const normalized = (text ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const match = GROUP_ALERT_PATTERN.exec(normalized);
  if (!match || !isGroupSlug(match[1])) return null;
  const request = alertCommand(`alert ${match[2]}`);
  return request ? { slug: match[1], request } : null;
}

/** The heads-up members get when an alert is set: "degens · @whale set an alert: BTC above $100,000." */
export function headsUpText(slug: string, setter: string, summary: string): string {
  return `${slug} · @${setter} set an alert: ${summary}.`;
}

/** "you, its only member" or "its 4 members, you included". */
function whoGetsIt(members: number): string {
  return members <= 1 ? "you, its only member" : `its ${members} members, you included`;
}

/**
 * Sets a group alert if a newly received text asks for one, tells the
 * setter, and gives everyone else in the group a heads-up. Only the
 * group's owner and admins can. Returns whether it was a group alert
 * command.
 */
export async function answerGroupAlertCommand(text: NewInboundText): Promise<boolean> {
  const asked = groupAlertCommand(text.body);
  if (!asked) return false;
  const { slug, request } = asked;
  const { coin } = request;
  const reply = (body: string) =>
    replyInConversation({
      conversationId: text.conversationId,
      to: text.from,
      text: body,
      // One reply per inbound text, even if this runs twice.
      idempotencyKey: `group-alert-set-${text.messageId}`,
    });

  const group = await groupToAlert(text.from, slug);
  if (group === "no-group") {
    await reply(`There's no group called "${slug}". Check the name and try again.`);
    return true;
  }
  if (group === "forbidden") {
    await reply(
      !(await getUsername(text.from))
        ? `Pick a username first, at ${groupsLink("/settings")}. Only a group's owner and admins can set its alerts.`
        : `Only the owner and admins of ${slug} can set its alerts.`,
    );
    return true;
  }

  if (
    request.kind === "percent" &&
    !(request.percent >= MIN_PERCENT && request.percent < MAX_PERCENT)
  ) {
    await reply(
      `A percent alert needs a move of at least ${MIN_PERCENT}% and under ${MAX_PERCENT}%, like "alert ${slug} ${coin.symbol.toLowerCase()} 5%".`,
    );
    return true;
  }

  // The same cap as personal alerts, counting both: alerts the setter has
  // waiting, for themselves and their groups.
  const db = getDb();
  const { count, error: countError } = await db
    .from("price_alerts")
    .select("id", { count: "exact", head: true })
    .eq("handle", text.from)
    .is("triggered_at", null);
  if (countError) throw new Error(`Counting price alerts failed: ${countError.message}`);
  if ((count ?? 0) >= MAX_PENDING_PER_HANDLE) {
    await reply(
      `You already have ${MAX_PENDING_PER_HANDLE} alerts waiting, the most at once, counting group alerts. Wait for one to go off before setting another.`,
    );
    return true;
  }

  let price: number;
  try {
    price = await getUsdPrice(coin);
  } catch (error) {
    console.error(`Fetching the ${coin.symbol} price for a group alert failed`, error);
    await reply(`Couldn't get the ${coin.name} price to set that alert. Try again in a minute.`);
    return true;
  }

  let terms: AlertTerms;
  let confirmation: string;
  if (request.kind === "percent") {
    const { percent } = request;
    terms = { kind: "percent", percent, baseline_usd: price };
    const above = price * (1 + percent / 100);
    const below = price * (1 - percent / 100);
    confirmation = `Alert set for ${group.slug}: I'll text ${whoGetsIt(group.members)}, when ${coin.symbol} ${percentCondition(percent, price)}, its price now (above ${USD.format(above)} or below ${USD.format(below)}).`;
  } else {
    const { targetUsd } = request;
    if (price === targetUsd) {
      await reply(`${coin.name} (${coin.symbol}) is at ${formatTarget(targetUsd)} right now.`);
      return true;
    }
    const direction = targetUsd > price ? "above" : "below";
    terms = { kind: "price", target_usd: targetUsd, direction };
    confirmation = `Alert set for ${group.slug}: I'll text ${whoGetsIt(group.members)}, when ${coin.symbol} is ${alertCondition(direction, targetUsd)}. It's ${USD.format(price)} now.`;
  }

  // Saved once per inbound text. A rerun (after a crash, say) finds the row
  // and texts again with the same keys, so nobody gets a text twice.
  const { error } = await db
    .from("price_alerts")
    .upsert(
      {
        source_message_id: text.messageId,
        conversation_id: text.conversationId,
        handle: text.from,
        group_id: group.id,
        coin_id: coin.id,
        coin_symbol: coin.symbol,
        ...terms,
      },
      { onConflict: "source_message_id", ignoreDuplicates: true },
    );
  if (error) throw new Error(`Saving a group alert failed: ${error.message}`);
  const { data: saved, error: savedError } = await db
    .from("price_alerts")
    .select("id")
    .eq("source_message_id", text.messageId)
    .maybeSingle();
  if (savedError || !saved) {
    throw new Error(`Loading a saved group alert failed: ${savedError?.message ?? "not found"}`);
  }
  const alertId = (saved as { id: number }).id;

  await reply(confirmation);
  await headsUp(group, text.from, alertId, alertSummary({ ...terms, coin_symbol: coin.symbol }));
  return true;
}

/** Tells everyone else in the group about a new alert, each on their own. */
async function headsUp(group: AlertingGroup, setter: string, alertId: number, summary: string) {
  const texts = await textGroup({
    groupId: group.id,
    handle: setter,
    skip: setter,
    compose: ({ slug, setter: name }) => headsUpText(slug, name, summary),
    key: (memberId) => `group-alert-heads-up-${alertId}-${memberId}`,
  });
  if (texts && texts.failed + texts.unreachable > 0) {
    console.error(`Group alert ${alertId}'s heads-up missed ${texts.failed + texts.unreachable} members`);
  }
}

// ---------- on a group's page ----------

/** A group's pending alert, as its page lists it. */
export type GroupAlert = { id: number; summary: string; setter: string };

type GroupAlertRow = AlertTerms & { id: number; coin_symbol: string; handle: string };

/**
 * A group's pending alerts, for someone in it: by coin, then lowest
 * target, then percent alerts. Null if `handle` isn't in the group.
 */
export async function listGroupAlerts(handle: string, slug: string): Promise<GroupAlert[] | null> {
  const mine = await activeRole(handle, slug);
  if (!mine) return null;
  const { data, error } = await getDb()
    .from("price_alerts")
    .select("id, handle, kind, coin_symbol, target_usd, direction, percent, baseline_usd")
    .eq("group_id", mine.groupId)
    .is("triggered_at", null)
    .order("coin_symbol")
    .order("target_usd")
    .order("percent")
    .order("id");
  if (error) throw new Error(`Loading a group's alerts failed: ${error.message}`);
  const rows = data as GroupAlertRow[];
  const names = await usernamesOf(rows.map((row) => row.handle));
  return rows.map((row) => ({
    id: row.id,
    summary: alertSummary(row),
    setter: names.get(row.handle) ?? "someone",
  }));
}

/**
 * Deletes one of a group's pending alerts, if `handle` is the group's owner
 * or an admin. Returns the deleted alert's summary, or why not.
 */
export async function deleteGroupAlert(
  handle: string,
  slug: string,
  alertId: number,
): Promise<{ summary: string } | "forbidden" | "gone"> {
  const mine = await activeRole(handle, slug);
  if (!mine || mine.role === "member") return "forbidden";
  const { data, error } = await getDb()
    .from("price_alerts")
    .delete()
    .eq("id", alertId)
    .eq("group_id", mine.groupId)
    .is("triggered_at", null)
    .select("kind, coin_symbol, target_usd, direction, percent, baseline_usd");
  if (error) throw new Error(`Deleting a group alert failed: ${error.message}`);
  const [row] = data as (AlertTerms & { coin_symbol: string })[];
  return row ? { summary: alertSummary(row) } : "gone";
}
