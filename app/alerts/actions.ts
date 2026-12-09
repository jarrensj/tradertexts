"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { coinById, type Coin } from "@/lib/coinmarketcap";
import { latestConversationId } from "@/lib/inbound-texts";
import {
  alertCondition,
  changeAlertTarget,
  deleteWebAlert,
  formatTarget,
  MAX_PENDING_PER_HANDLE,
  parseTargetUsd,
  setPriceAlert,
  type TargetResult,
} from "@/lib/price-alerts";
import { USD } from "@/lib/price-commands";
import { getSessionHandle } from "@/lib/session";

/** What an action on /alerts did, for the page to announce. */
export type AlertsResult = { ok: boolean; message: string };

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const NOT_WAITING = "That alert isn't waiting any more. It may have just gone off.";

// Each action reads the session itself (it can be POSTed to directly) and
// acts only on the logged-in person's alerts. Logged out, it goes to /login.
async function requireHandle(): Promise<string> {
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/alerts");
  return handle;
}

/** An alert id from a form, if it's a plausible one. */
function alertId(formData: FormData): number | null {
  const id = Number(formData.get("id"));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const BAD_TARGET: AlertsResult = {
  ok: false,
  message: "Enter a target price like 50,000 or 50k.",
};

/** The page's wording for a target that wasn't set, matching the texts'. */
function notSet(
  coin: Coin,
  targetUsd: number,
  result: Exclude<TargetResult, { status: "set" }>,
): AlertsResult {
  switch (result.status) {
    case "full":
      return {
        ok: false,
        message: `You already have ${MAX_PENDING_PER_HANDLE} alerts waiting, the most at once. Delete one or wait for one to go off.`,
      };
    case "no-price":
      return {
        ok: false,
        message: `Couldn't get the ${coin.name} price to set that alert. Try again in a minute.`,
      };
    case "at-target":
      return {
        ok: false,
        message: `${coin.name} (${coin.symbol}) is at ${formatTarget(targetUsd)} right now.`,
      };
  }
}

/**
 * Sets an alert from the form. It goes off in the conversation the person
 * last texted from, since there's no text of theirs to answer.
 */
export async function addAlert(formData: FormData): Promise<AlertsResult> {
  const handle = await requireHandle();
  const coin = coinById(Number(formData.get("coin")));
  if (!coin) return { ok: false, message: "Pick a coin." };
  const targetUsd = parseTargetUsd(String(formData.get("target") ?? ""));
  if (targetUsd === null) return BAD_TARGET;

  let result: TargetResult;
  try {
    const conversationId = await latestConversationId(handle);
    if (!conversationId) {
      return {
        ok: false,
        message: "Text anything to TraderTexts first, so alerts have somewhere to go.",
      };
    }
    result = await setPriceAlert({
      handle,
      conversationId,
      // Text-set alerts use the inbound text's id; these have none.
      sourceMessageId: `web-${randomUUID()}`,
      coin,
      targetUsd,
    });
  } catch (error) {
    console.error("Setting a price alert from the website failed", error);
    return { ok: false, message: TRY_AGAIN };
  }
  if (result.status !== "set") return notSet(coin, targetUsd, result);

  refresh();
  return {
    ok: true,
    message: `Alert set: you'll get a text when ${coin.symbol} is ${alertCondition(result.direction, targetUsd)}. It's ${USD.format(result.priceUsd)} now.`,
  };
}

/** Changes a pending alert's target; the direction is worked out again. */
export async function changeAlert(formData: FormData): Promise<AlertsResult> {
  const handle = await requireHandle();
  const id = alertId(formData);
  if (id === null) return { ok: false, message: NOT_WAITING };
  const targetUsd = parseTargetUsd(String(formData.get("target") ?? ""));
  if (targetUsd === null) return BAD_TARGET;

  let result;
  try {
    result = await changeAlertTarget(handle, id, targetUsd);
  } catch (error) {
    console.error("Changing a price alert from the website failed", error);
    return { ok: false, message: TRY_AGAIN };
  }
  if (result.status === "missing") return { ok: false, message: NOT_WAITING };
  if (result.status !== "set") return notSet(result.coin, targetUsd, result);

  refresh();
  return {
    ok: true,
    message: `Alert changed: you'll get a text when ${result.coin.symbol} is ${alertCondition(result.direction, targetUsd)}. It's ${USD.format(result.priceUsd)} now.`,
  };
}

/** Deletes a pending alert so it never goes off. */
export async function deleteAlert(formData: FormData): Promise<AlertsResult> {
  const handle = await requireHandle();
  const id = alertId(formData);
  if (id === null) return { ok: false, message: NOT_WAITING };

  let deleted;
  try {
    deleted = await deleteWebAlert(handle, id);
  } catch (error) {
    console.error("Deleting a price alert from the website failed", error);
    return { ok: false, message: TRY_AGAIN };
  }
  if (!deleted) return { ok: false, message: NOT_WAITING };

  refresh();
  return {
    ok: true,
    message: `Deleted your ${deleted.coinSymbol} ${alertCondition(deleted.direction, deleted.targetUsd)} alert.`,
  };
}
