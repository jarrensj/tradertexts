"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  GATE_COOKIE,
  GATE_COOKIE_MAX_AGE,
  gateConfigError,
  safeReturnPath,
  unlock,
} from "@/lib/gate";
import { forgetGateFailures, gateClient, startGateAttempt } from "@/lib/gate-failures";

export type GateState = {
  /** Bumped on every submission, so a repeated error is announced again. */
  attempt: number;
  error: string | null;
};

function tooManyError(retryAt: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((retryAt - now) / 60_000));
  const wait = minutes === 1 ? "1 minute" : `${minutes} minutes`;
  return `Too many wrong passwords. Try again in ${wait}.`;
}

/**
 * The gate form's action: the right password sets the gate cookie and goes
 * on to `from`. While too many wrong passwords have been tried, from this
 * client or from everyone, it says how long to wait without checking the
 * password. Never logs the password or the client's address.
 */
export async function enterPassword(
  previous: GateState,
  formData: FormData,
): Promise<GateState> {
  const from = safeReturnPath(String(formData.get("from") ?? ""));
  const attempt = previous.attempt + 1;
  const fail = (error: string): GateState => ({ attempt, error });

  const configError = gateConfigError();
  if (configError) {
    console.error(`The site gate can't unlock: ${configError}.`);
    return fail("The site is locked right now.");
  }

  const client = gateClient(await headers());
  let started;
  try {
    started = await startGateAttempt(client);
  } catch (error) {
    console.error("Checking the site password limits failed", error);
    return fail("Couldn't check the password. Try again in a minute.");
  }
  if (!started.allowed) {
    const who = started.limits.includes("everyone") ? "across everyone" : "from one client";
    console.warn(`Site password limit reached (too many wrong passwords ${who}); refused without checking.`);
    return fail(tooManyError(started.retryAt, Date.now()));
  }

  const token = unlock(String(formData.get("password") ?? ""));
  if (!token) return fail("Wrong password.");

  try {
    await forgetGateFailures(client);
  } catch (error) {
    // The password was right; its failures expire on their own.
    console.error("Clearing site password failures failed", error);
  }
  (await cookies()).set(GATE_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: GATE_COOKIE_MAX_AGE,
    path: "/",
  });
  redirect(from);
}
