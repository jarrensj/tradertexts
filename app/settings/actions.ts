"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { optInFromWeb } from "@/lib/opt-out-commands";
import { optOut } from "@/lib/opt-outs";
import { setUsername } from "@/lib/profiles";
import { getSessionHandle } from "@/lib/session";
import { setShowWatchlistMoves } from "@/lib/user-settings";
import { checkUsername } from "@/lib/usernames";

/** What turning texts off or on did, for the form to show. */
export type TextsState = { ok: boolean; message: string };

/**
 * Turns the logged-in person's texts off or on, as the form's `texts` field
 * says ("off" or "on"), so submitting twice changes nothing more. It reads
 * the session itself, since it can be POSTed to directly, and only ever
 * changes that person's texts. Logged out, it goes to /login.
 *
 * Off is an opt-out like a texted STOP, recorded as from the website, and
 * nothing is texted. On removes the opt-out, whatever made it, and texts
 * the same confirmation a START gets.
 */
export async function setTexts(
  _previous: TextsState,
  formData: FormData,
): Promise<TextsState> {
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/settings");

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
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/settings");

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

/**
 * What saving a username did, for the form to show: a message, and what was
 * typed so a refused name stays in the field to fix.
 */
export type UsernameState = { ok: boolean; message: string; typed: string };

// Long enough for any name worth fixing; a huge paste isn't sent back.
const MAX_ECHO = 100;

/**
 * Sets the logged-in person's username from the form. It reads the session
 * itself, since it can be POSTed to directly, and only ever saves to that
 * person's profile. Logged out, it goes to /login.
 */
export async function saveUsername(
  _previous: UsernameState,
  formData: FormData,
): Promise<UsernameState> {
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/settings");

  const value = formData.get("username");
  const typed = typeof value === "string" ? value : "";
  const echo = typed.length <= MAX_ECHO ? typed : "";
  const checked = checkUsername(typed);
  if ("error" in checked) return { ok: false, message: checked.error, typed: echo };

  let result;
  try {
    result = await setUsername(handle, checked.username);
  } catch (error) {
    console.error("Saving a username failed", error);
    return {
      ok: false,
      message: "Couldn't save your username. Try again in a minute.",
      typed: echo,
    };
  }
  if (result === "taken") {
    return { ok: false, message: "That username is taken.", typed: echo };
  }

  // Show the new name everywhere on the page.
  refresh();
  return {
    ok: true,
    message: `Saved. Your username is @${checked.username}.`,
    typed: checked.username,
  };
}
