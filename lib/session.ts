import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { connection } from "next/server";

// A logged-in person is a handle: the phone number (or iMessage email) that
// texted in a login code. The session cookie carries that handle and an
// expiry, signed with SESSION_SECRET, so there's no server-side session
// state; changing the secret logs everyone out. Without a usable secret
// nobody is logged in: it fails closed. This is separate from the site
// password gate (lib/gate.ts), which only guards the admin pages.
export const SESSION_COOKIE = "trader-texts-session";
const SESSION_DAYS = 30;
export const SESSION_MAX_AGE = SESSION_DAYS * 24 * 60 * 60; // in seconds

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

/**
 * A keyed hash (HMAC-SHA256, hex) of `value` under SESSION_SECRET, for
 * keeping something that identifies a person, like an IP address, without
 * keeping it: without the secret, nobody can tell what was hashed by trying
 * every value. `label` (no dots) keeps one use's hashes from matching
 * another's, or a session signature.
 */
export function keyedHash(label: string, value: string): string {
  const secret = sessionSecret();
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return createHmac("sha256", secret).update(`${label}.${value}`).digest("hex");
}

/**
 * A session cookie value for `handle`: "<payload>.<signature>", where the
 * payload is base64url JSON { h: handle, exp: unix seconds }.
 */
export function signSession(handle: string, now = Date.now()): string {
  const secret = sessionSecret();
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const exp = Math.floor(now / 1000) + SESSION_MAX_AGE;
  const payload = Buffer.from(JSON.stringify({ h: handle, exp })).toString("base64url");
  return `${payload}.${sign(payload, secret).toString("base64url")}`;
}

/**
 * The handle a session cookie value is for, or null unless its signature
 * checks out (compared in constant time) and it hasn't expired.
 */
export function verifySession(
  value: string | undefined,
  now = Date.now(),
): string | null {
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
  const { h, exp } = session as Record<string, unknown>;
  if (typeof h !== "string" || h === "" || typeof exp !== "number") return null;
  if (exp * 1000 <= now) return null;
  return h;
}

/**
 * The logged-in handle for the current request, or null. Pages and Server
 * Functions call this themselves rather than trusting a proxy: Server
 * Functions are reachable by direct POST.
 */
export async function getSessionHandle(): Promise<string | null> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  // Checking the expiry reads the clock, so this only runs for a real
  // request, never while prerendering or prefetching.
  await connection();
  return verifySession(value);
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
