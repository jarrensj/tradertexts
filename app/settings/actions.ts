"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { optInFromWeb } from "@/lib/opt-out-commands";
import { optOut } from "@/lib/opt-outs";
import { getSessionHandle } from "@/lib/session";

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
