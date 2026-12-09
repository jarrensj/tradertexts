import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { sessionsValidAfter } from "./session-revocations";

// A logged-in person is a handle: the phone number (or iMessage email) that
// texted in a login code. The session cookie carries that handle, when it
// was issued and when it expires, signed with SESSION_SECRET. Changing the
// secret logs everyone out. "Log out everywhere" logs out one number: it
// records a time, and that number's sessions issued before it stop counting
// (lib/session-revocations.ts). Without a usable secret nobody is logged
// in: it fails closed. This is separate from the site password gate
// (lib/gate.ts), which only guards the admin pages.
export const SESSION_COOKIE = "trader-texts-session";
const SESSION_DAYS = 30;
export const SESSION_MAX_AGE = SESSION_DAYS * 24 * 60 * 60; // in seconds

// Cookies signed before they carried an issue time always expired exactly
// 30 days after it, so that's when they were issued, to the second. Fixed
// here so a change to SESSION_DAYS can't change it.
const UNSTAMPED_SESSION_MAX_AGE = 30 * 24 * 60 * 60;

// Shorter secrets are treated as unset rather than signing with a weak key.
const MIN_SECRET_LENGTH = 32;

function sessionSecret(): string | undefined {
  const secret = process.env.SESSION_SECRET;
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : undefined;
}

/** Whether SESSION_SECRET is set. Without it nobody can log in. */
export function isSessionConfigured(): boolean {
  return sessionSecret() !== undefined;
}

// The label keeps these signatures from matching any other HMAC made with
// the same secret.
function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`session.${payload}`).digest();
}

/** A signed session: whose it is, and when it was issued (unix seconds). */
export type Session = { handle: string; issuedAt: number };

/**
 * A session cookie value for `handle`: "<payload>.<signature>", where the
 * payload is base64url JSON { h: handle, iat: issued, exp: expires }, both
 * times in unix seconds.
 */
export function signSession(handle: string, now = Date.now()): string {
  const secret = sessionSecret();
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const iat = Math.floor(now / 1000);
  const exp = iat + SESSION_MAX_AGE;
  const payload = Buffer.from(JSON.stringify({ h: handle, iat, exp })).toString("base64url");
  return `${payload}.${sign(payload, secret).toString("base64url")}`;
}

/**
 * The session a cookie value holds, or null unless its signature checks out
 * (compared in constant time) and it hasn't expired. This doesn't check
 * whether its number has logged out everywhere since; that's
 * getVerifiedSessionHandle's job.
 */
export function verifySession(
  value: string | undefined,
  now = Date.now(),
): Session | null {
  const secret = sessionSecret();
  if (!secret || !value) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;

  const expected = sign(payload, secret);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  let session: unknown;
  try {
    session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!session || typeof session !== "object") return null;
  const { h, iat, exp } = session as Record<string, unknown>;
  if (typeof h !== "string" || h === "" || typeof exp !== "number") return null;
  if (iat !== undefined && typeof iat !== "number") return null;
  if (exp * 1000 <= now) return null;
  return {
    handle: h,
    issuedAt: typeof iat === "number" ? iat : exp - UNSTAMPED_SESSION_MAX_AGE,
  };
}

/** This request's signed, unexpired session, if it has one. */
async function signedSession(): Promise<Session | null> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  // Checking the expiry reads the clock, so this only runs for a real
  // request, never while prerendering or prefetching.
  await connection();
  return verifySession(value);
}

/**
 * The logged-in handle for the current request, or null if it isn't logged
 * in: no session, or one that's expired, forged, or issued before its
 * number last logged out everywhere. Anything that shows or changes a
 * person's data gets their handle here. Pages and Server Functions call it
 * themselves rather than trusting a proxy: Server Functions are reachable
 * by direct POST.
 *
 * A signed session costs one database lookup. If that fails, this throws
 * rather than guess, and callers fail closed: pages show an error, and
 * Server Functions change nothing.
 */
export async function getVerifiedSessionHandle(): Promise<string | null> {
  const session = await signedSession();
  if (!session) return null;
  const validAfter = await sessionsValidAfter(session.handle);
  // issuedAt is in whole seconds and validAfter has milliseconds, so a
  // session issued in the same second as logging out everywhere counts as
  // before it, even if it came just after. That only costs logging in
  // again, and never lets one from just before it through.
  if (validAfter !== null && session.issuedAt * 1000 < validAfter) return null;
  return session.handle;
}

/**
 * Whether this request has a signed, unexpired session cookie. Signature
 * only: it doesn't check for "log out everywhere", so a logged-out copy of
 * a cookie still counts. That's enough to choose between "log in" and "log
 * out" links, and nothing more: it doesn't say whose session it is, so
 * anything personal uses getVerifiedSessionHandle().
 */
export async function hasSessionCookie(): Promise<boolean> {
  return (await signedSession()) !== null;
}

/** Logs this browser in as `handle` for 30 days. Server Functions only. */
export async function startSession(handle: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, signSession(handle), {
    httpOnly: true,
    sameSite: "lax",
    // Like the gate cookie: Secure wherever the site is deployed, so local
    // development over plain http still works.
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_MAX_AGE,
    path: "/",
  });
}

/** Logs this browser out. Server Functions only. */
export async function endSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

/**
 * How a page names the logged-in handle without showing all of it: "the
 * number ending in 0123", or the iMessage email.
 */
export function describeHandle(handle: string): string {
  if (handle.includes("@")) return handle;
  const digits = handle.replace(/\D/g, "");
  return `the number ending in ${digits.slice(-4)}`;
}
