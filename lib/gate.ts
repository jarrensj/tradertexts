import { createHmac, timingSafeEqual } from "node:crypto";

// The whole site sits behind one shared password, SITE_PASSWORD. The gate
// cookie holds an HMAC of a fixed label keyed by that password, so there is
// no server-side session state, and changing the password signs every
// browser out. With no SITE_PASSWORD set, nothing unlocks the site: it fails
// closed rather than exposing the pages.
export const GATE_COOKIE = "trader-texts-gate";
export const GATE_COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days, in seconds

function sitePassword(): string | undefined {
  return process.env.SITE_PASSWORD || undefined;
}

/** Whether SITE_PASSWORD is set. Without it the site stays locked. */
export function isGateConfigured(): boolean {
  return sitePassword() !== undefined;
}

/** The cookie value that unlocks the site for the current password. */
function gateToken(password: string): string {
  return createHmac("sha256", password)
    .update("trader-texts-gate")
    .digest("base64url");
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Whether a gate cookie value unlocks the site. */
export function hasAccess(cookieValue: string | undefined): boolean {
  const password = sitePassword();
  if (!password || !cookieValue) return false;
  return constantTimeEqual(cookieValue, gateToken(password));
}

/**
 * Checks a password typed into the gate. Returns the cookie value to set
 * when it's right, or null when it's wrong or no password is configured.
 */
export function unlock(given: string): string | null {
  const password = sitePassword();
  if (!password || !constantTimeEqual(given, password)) return null;
  return gateToken(password);
}

/** A same-site path to return to after unlocking; anything else becomes "/". */
export function safeReturnPath(from: string | null | undefined): string {
  if (!from || !from.startsWith("/") || from.startsWith("//")) return "/";
  // "/\evil.com" is treated as "//evil.com" by some browsers.
  if (from.startsWith("/\\")) return "/";
  return from;
}
