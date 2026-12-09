"use server";

import { refresh } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { optInFromWeb } from "@/lib/opt-out-commands";
import { optOut } from "@/lib/opt-outs";
import { endSession, getVerifiedSessionHandle } from "@/lib/session";
import { endEverySession } from "@/lib/session-revocations";
import { setShowWatchlistMoves } from "@/lib/user-settings";

/**
 * The logged-in handle, or a message saying to try again if the session
 * couldn't be checked: then the action changes nothing. Logged out, or
 * logged out everywhere since, it goes to /login.
 */
async function sessionHandle(): Promise<string | { failed: string }> {
  let handle;
  try {
    handle = await getVerifiedSessionHandle();
  } catch (error) {
    console.error("Checking the session failed", error);
    return { failed: "Couldn't check that you're logged in. Try again in a minute." };
  }
  if (!handle) redirect("/login?from=/settings");
  return handle;
}

/** What turning texts off or on did, for the form to show. */
export type TextsState = { ok: boolean; message: string };

/**
 * Turns the logged-in person's texts off or on, as the form's `texts` field
 * says ("off" or "on"), so submitting twice changes nothing more. It reads
 * and checks the session itself, since it can be POSTed to directly, and
 * only ever changes that person's texts. Logged out, it goes to /login.
 *
 * Off is an opt-out like a texted STOP, recorded as from the website, and
 * nothing is texted. On removes the opt-out, whatever made it, and texts
 * the same confirmation a START gets.
 */
export async function setTexts(
  _previous: TextsState,
  formData: FormData,
): Promise<TextsState> {
  const handle = await sessionHandle();
  if (typeof handle !== "string") return { ok: false, message: handle.failed };

  const texts = formData.get("texts");
  if (texts !== "off" && texts !== "on") {
    return { ok: false, message: "Choose whether to turn texts off or on." };
  }

  try {
    if (texts === "off") await optOut(handle, { source: "web" });
    else await optInFromWeb(handle);
  } catch (error) {
    console.error(`Turning texts ${texts} failed`, error);
    return { ok: false, message: `Couldn't turn texts ${texts}. Try again in a minute.` };
  }

  // Show the new state everywhere on the page.
  refresh();
  return { ok: true, message: `Saved. Texts are ${texts}.` };
}

/** What turning watchlist moves on or off did, for the form to show. */
export type WatchlistMovesState = { ok: boolean; message: string };

/**
 * Turns showing how much each watchlist item moved since the last check on
 * or off for the logged-in person, as the form's `moves` field says ("on"
 * or "off"). Like setTexts, it reads the session itself and only ever
 * changes that person's settings; logged out, it goes to /login.
 */
export async function setWatchlistMoves(
  _previous: WatchlistMovesState,
  formData: FormData,
): Promise<WatchlistMovesState> {
  const handle = await sessionHandle();
  if (typeof handle !== "string") return { ok: false, message: handle.failed };

  const moves = formData.get("moves");
  if (moves !== "on" && moves !== "off") {
    return { ok: false, message: "Choose whether to turn this on or off." };
  }

  try {
    await setShowWatchlistMoves(handle, moves === "on");
  } catch (error) {
    console.error("Saving the watchlist moves setting failed", error);
    return { ok: false, message: "Couldn't save that. Try again in a minute." };
  }

  // Show the new setting everywhere on the page.
  refresh();
  return {
    ok: true,
    message:
      moves === "on"
        ? "Saved. Watchlists will show moves since your last check."
        : "Saved. Watchlists will show prices only.",
  };
}

/** What logging out everywhere did, if it didn't go to /login. */
export type LogOutEverywhereState = { ok: boolean; message: string };

/**
 * Logs the logged-in number out of every browser, this one included, and
 * goes to /login. Only a session that still counts can do this, so a copy
 * of a cookie that's already been logged out can't keep logging its owner
 * out. If the session can't be checked or the time can't be saved, it says
 * to try again and nobody is logged out.
 */
export async function logOutEverywhere(): Promise<LogOutEverywhereState> {
  const handle = await sessionHandle();
  if (typeof handle !== "string") return { ok: false, message: handle.failed };

  try {
    await endEverySession(handle);
  } catch (error) {
    console.error("Logging out everywhere failed", error);
    return { ok: false, message: "Couldn't log out everywhere. Try again in a minute." };
  }

  await endSession();
  // Replace, so Back doesn't return to the settings of a logged-out session.
  redirect("/login", RedirectType.replace);
}
