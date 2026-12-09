"use server";

import { cookies } from "next/headers";
import { redirect, RedirectType } from "next/navigation";
import {
  claimChallenge,
  LOGIN_COOKIE,
  LOGIN_COOKIE_MAX_AGE,
  openChallenge,
  type ShownCode,
} from "@/lib/login-challenges";
import { endSession, isSessionConfigured, startSession } from "@/lib/session";
import { returnPath } from "./return-path";

// The login token cookie is only ever needed on this page, so it's only
// sent here.
const LOGIN_COOKIE_PATH = "/login";

export type CodeResult = { ok: true; shown: ShownCode } | { ok: false; error: string };

/**
 * Gets this browser a code to text in (its current one if it still works),
 * and keeps the matching token in an httpOnly cookie.
 */
export async function getLoginCode(): Promise<CodeResult> {
  if (!isSessionConfigured() || !process.env.MSGBUBBLES_PHONE_NUMBER) {
    return { ok: false, error: "Logging in isn't available right now." };
  }

  const cookieStore = await cookies();
  let opened;
  try {
    opened = await openChallenge(cookieStore.get(LOGIN_COOKIE)?.value);
  } catch (error) {
    console.error("Opening a login challenge failed", error);
    return { ok: false, error: "Couldn't get a login code. Try again in a minute." };
  }
  if ("busy" in opened) {
    return {
      ok: false,
      error: "Lots of people are logging in right now. Try again in a few minutes.",
    };
  }

  cookieStore.set(LOGIN_COOKIE, opened.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: LOGIN_COOKIE_MAX_AGE,
    path: LOGIN_COOKIE_PATH,
  });
  return { ok: true, shown: opened.shown };
}

export type LoginCheck = { state: "waiting" | "expired" };

/**
 * The page polls this while it shows a code. Once the code has been texted
 * in, it logs this browser in as the number that texted it (once: the
 * challenge is used up) and goes on to `from`.
 */
export async function checkLogin(from: string): Promise<LoginCheck> {
  const cookieStore = await cookies();
  let claim;
  try {
    claim = await claimChallenge(cookieStore.get(LOGIN_COOKIE)?.value);
  } catch (error) {
    console.error("Checking a login challenge failed", error);
    // The next poll tries again.
    return { state: "waiting" };
  }
  if (!("handle" in claim)) return { state: claim.state };

  await startSession(claim.handle);
  cookieStore.delete({ name: LOGIN_COOKIE, path: LOGIN_COOKIE_PATH });
  // Replace, so Back doesn't return to a code that's been used.
  redirect(returnPath(from), RedirectType.replace);
}

/** Logs this browser out. */
export async function logOut() {
  await endSession();
  redirect("/", RedirectType.replace);
}
