"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { setUsername } from "@/lib/profiles";
import { getSessionHandle } from "@/lib/session";
import { checkUsername } from "@/lib/usernames";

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
