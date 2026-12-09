import { createHash, timingSafeEqual } from "node:crypto";
import { sign, signingSecret } from "./signing";

// The private pages sit behind one shared password, SITE_PASSWORD. The right
// password gets a gate cookie, "<payload>.<signature>": the payload is
// base64url JSON { iat: unix seconds it was issued }, and the signature is
// an HMAC under SESSION_SECRET of the payload and a hash of the current
// password. So there's no server-side session state; the server refuses a
// cookie 30 days after it was issued, whatever the browser does; changing
// SITE_PASSWORD (or SESSION_SECRET) signs every browser out; and a stolen
// cookie can't be used to guess the password offline without
// SESSION_SECRET. Unless both are set, nothing unlocks the site: it fails
// closed rather than exposing the pages or signing with the password alone.
// Wrong passwords are limited in lib/gate-failures.ts.
// TODO: Replace the shared password with admin phone numbers that log in by
// text code (lib/session.ts), so each admin is signed in and out on their
// own and there's no shared password to guess.
export const GATE_COOKIE = "trader-texts-gate";
const GATE_DAYS = 30;
export const GATE_COOKIE_MAX_AGE = GATE_DAYS * 24 * 60 * 60; // in seconds

/** How far ahead an issued-at time may be, for servers' clocks a little apart. */
const CLOCK_SKEW_MS = 60 * 1000;

function sitePassword(): string | undefined {
  return process.env.SITE_PASSWORD || undefined;
}

/**
 * What keeps the gate from unlocking, if anything: SITE_PASSWORD unset, or
 * SESSION_SECRET unset or shorter than 32 characters.
 */
export function gateConfigError(): string | null {
  if (!sitePassword()) return "SITE_PASSWORD isn't set";
  if (!signingSecret()) {
    return "SESSION_SECRET isn't set or is shorter than 32 characters";
  }
  return null;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

// The "gate" label keeps this from matching any other HMAC made with
// SESSION_SECRET, such as a session cookie's signature.
function signature(payload: string, password: string, secret: string): Buffer {
  const passwordHash = sha256(password).toString("base64url");
  return sign("gate", `${passwordHash}.${payload}`, secret);
}

/** A gate cookie value issued at `now`. */
function gateToken(password: string, secret: string, now: number): string {
  const iat = Math.floor(now / 1000);
  const payload = Buffer.from(JSON.stringify({ iat })).toString("base64url");
  return `${payload}.${signature(payload, password, secret).toString("base64url")}`;
}

/**
 * Whether a gate cookie value unlocks the site: signed for the current
 * password and secret (compared in constant time), and issued less than 30
 * days ago.
 */
export function hasAccess(value: string | undefined, now = Date.now()): boolean {
  const password = sitePassword();
  const secret = signingSecret();
  if (!password || !secret || !value) return false;
  const parts = value.split(".");
  if (parts.length !== 2) return false;
  const [payload, given] = parts;

  const expected = signature(payload, password, secret);
  const givenBytes = Buffer.from(given, "base64url");
  if (givenBytes.length !== expected.length || !timingSafeEqual(givenBytes, expected)) {
    return false;
  }

  let iat: unknown;
  try {
    iat = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))?.iat;
  } catch {
    return false;
  }
  if (typeof iat !== "number" || !Number.isFinite(iat)) return false;
  const issuedAt = iat * 1000;
  return issuedAt <= now + CLOCK_SKEW_MS && now - issuedAt < GATE_COOKIE_MAX_AGE * 1000;
}

/**
 * Checks a password typed into the gate. Returns the cookie value to set
 * when it's right, or null when it's wrong or the gate isn't configured.
 * The comparison takes the same time whatever was typed: both sides are
 * hashed to the same length first. Callers check the wrong-password limits
 * before calling this.
 */
export function unlock(given: string, now = Date.now()): string | null {
  const password = sitePassword();
  const secret = signingSecret();
  if (!password || !secret) return null;
  if (!timingSafeEqual(sha256(given), sha256(password))) return null;
  return gateToken(password, secret, now);
}

// Any origin works as a base for resolving a path; this one can't be real.
const RETURN_BASE = "https://return-path.invalid";

/**
 * A same-site path to return to after unlocking or logging in; anything
 * else becomes "/". Browsers drop tabs and newlines from URLs and read "\"
 * as "/", so "/<tab>/evil.example" or "/\evil.example" would leave the
 * site: anything with a control character or backslash is refused. The
 * rest is resolved the way a browser would, kept only if it stays on this
 * site, and returned normalized. A normalized path starting with "//"
 * ("/.//evil.example" becomes "//evil.example") is refused too, since a
 * browser reads that as another site.
 */
export function safeReturnPath(from: string | null | undefined): string {
  if (!from || !from.startsWith("/")) return "/";
  if (/[\u0000-\u001f\u007f\\]/.test(from)) return "/";
  let url: URL;
  try {
    url = new URL(from, RETURN_BASE);
  } catch {
    return "/";
  }
  if (url.origin !== RETURN_BASE || url.pathname.startsWith("//")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
