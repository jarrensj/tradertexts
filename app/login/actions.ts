"use server";

import { cookies, headers } from "next/headers";
import { redirect, RedirectType } from "next/navigation";
import { clientKey } from "@/lib/client-ip";
import {
  claimChallenge,
  forgetChallenge,
  LOGIN_COOKIE,
  LOGIN_COOKIE_MAX_AGE,
  openChallenge,
  type ShownCode,
} from "@/lib/login-challenges";
import { toE164 } from "@/lib/phone";
import { endSession, isSessionConfigured, startSession } from "@/lib/session";
import { returnPath } from "./return-path";

// The login token cookie is only ever needed on this page, so it's only
// sent here.
const LOGIN_COOKIE_PATH = "/login";

export type CodeResult = { ok: true; shown: ShownCode } | { ok: false; error: string };

const BUSY_ERROR = "Lots of people are logging in right now. Try again in a few minutes.";

function waitError(seconds: number): string {
  const wait = seconds === 1 ? "1 second" : `${seconds} seconds`;
  return `You just asked for a code. Try again in ${wait}.`;
}

function ipLimitError(minutes: number): string {
  const wait = minutes === 1 ? "1 minute" : `${minutes} minutes`;
  return `Too many login requests from here. Try again in ${wait}.`;
}

/**
 * Gets this browser a code to text in from `phone` (its current one if it
 * still works), and keeps the matching token in an httpOnly cookie. Nothing
 * is texted to the number. A new code replaces this browser's last one,
 * never another browser's; within 30 seconds of that one, or past the
 * limit for this IP, it says how long to wait instead.
 */
export async function startLogin(phone: string): Promise<CodeResult> {
  if (!isSessionConfigured() || !process.env.MSGBUBBLES_PHONE_NUMBER) {
    return { ok: false, error: "Logging in isn't available right now." };
  }
  const typed = typeof phone === "string" ? phone.trim() : "";
  if (!typed) return { ok: false, error: "Enter your phone number." };
  const e164 = toE164(typed);
  if (!e164) {
    return {
      ok: false,
      error:
        "That isn't a phone number we can use. Enter a US number with its area code, or start with + and the country code.",
    };
  }

  const cookieStore = await cookies();
  const client = clientKey(await headers());
  let opened;
  try {
    opened = await openChallenge(cookieStore.get(LOGIN_COOKIE)?.value, e164, client);
  } catch (error) {
    console.error("Opening a login challenge failed", error);
    return { ok: false, error: "Couldn't get a login code. Try again in a minute." };
  }
  if ("busy" in opened) return { ok: false, error: BUSY_ERROR };
  if ("waitSeconds" in opened) return { ok: false, error: waitError(opened.waitSeconds) };
  if ("ipWaitMinutes" in opened) {
    return { ok: false, error: ipLimitError(opened.ipWaitMinutes) };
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

/**
 * Drops this browser's code, if it hasn't been texted in, so its person can
 * start again with a different number.
 */
export async function cancelLogin(): Promise<void> {
  const cookieStore = await cookies();
  try {
    await forgetChallenge(cookieStore.get(LOGIN_COOKIE)?.value);
  } catch (error) {
    // Left alone, it expires on its own.
    console.error("Dropping a login challenge failed", error);
  }
  cookieStore.delete({ name: LOGIN_COOKIE, path: LOGIN_COOKIE_PATH });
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
