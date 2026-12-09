import "server-only";

import { createHash, randomBytes, randomInt } from "node:crypto";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";
import { isOptedOut } from "./opt-outs";
import { keyedHash } from "./session";
import { getDb } from "./supabase";

// Logging in on the web by text. Someone types their phone number on /login
// and is shown a 6-digit code; they text it to the app's number from that
// phone; the browser that showed it then picks up a session for that number.
// The app never texts first: typing a number sends nothing. Only a text from
// the typed number can use the code. The browser holds a random token in an
// httpOnly cookie, and the table keeps only the token's hash, so the code
// alone, or a copy of the table, can't claim a login. A browser has one live
// code at a time, and a new one at most every 30 seconds. A number can have
// a few, one per browser asking, so typing someone's number can't cancel the
// code on their screen. Each client IP gets a limited number of codes.

/** How long a shown code can be texted in. */
const CODE_TTL_MS = 10 * 60 * 1000;
/** How long after a code is texted in its browser can still pick it up. */
const CLAIM_WINDOW_MS = 10 * 60 * 1000;
/**
 * Codes that can still be texted in, across everyone, past which /login
 * stops handing out new ones: the last resort if a flood gets past the
 * limits per IP. Dropped and expired codes don't count, so they can't keep
 * anyone out.
 */
const MAX_OPEN_CHALLENGES = 500;
/**
 * Live codes a number can have at once, one per browser asking for it. A
 * new code past this drops the oldest code of the IP holding the most of
 * them, so pushing out a code asked from another IP takes this many IPs
 * (see open_login_challenge in 0026_login_challenges_per_browser.sql).
 */
const MAX_LIVE_CODES_PER_PHONE = 5;
/** New codes one client (see clientKey) can ask for per window. */
const IP_REQUEST_LIMIT = 10;
const IP_REQUEST_WINDOW_MS = 10 * 60 * 1000;
/**
 * How soon after a browser was shown a new code it can be shown another. A
 * new code only replaces its own browser's last one, so other people asking
 * for the same number never make anyone wait.
 */
const REQUEST_COOLDOWN_MS = 30 * 1000;
/** Tries at a code no open challenge already has. */
const CODE_ATTEMPTS = 5;

/** The cookie holding this browser's login token. */
export const LOGIN_COOKIE = "trader-texts-login";
/** Long enough to text a code in at the last second, then pick it up. */
export const LOGIN_COOKIE_MAX_AGE = (CODE_TTL_MS + CLAIM_WINDOW_MS) / 1000;

/** A code as /login shows it, with the number it must be texted from. */
export type ShownCode = { code: string; expiresAt: string; phone: string };

type ChallengeRow = {
  id: number;
  phone: string;
  code: string;
  expires_at: string;
  verified_at: string | null;
  used_at: string | null;
  dropped_at: string | null;
};

const shownFrom = (row: ChallengeRow): ShownCode => ({
  code: row.code,
  expiresAt: row.expires_at,
  phone: row.phone,
});

/** A random 6-digit code, from a CSPRNG. */
export function newCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Where a challenge stands: waiting for its text, texted in and ready to
 * pick up, or no longer usable (expired, dropped for a newer code or another
 * number, picked up, or left too long).
 */
function stateOf(
  row: ChallengeRow,
  now: number,
): "waiting" | "verified" | "expired" {
  if (row.used_at) return "expired";
  if (row.verified_at) {
    return Date.parse(row.verified_at) + CLAIM_WINDOW_MS > now
      ? "verified"
      : "expired";
  }
  if (row.dropped_at) return "expired";
  return Date.parse(row.expires_at) > now ? "waiting" : "expired";
}

async function findChallenge(token: string): Promise<ChallengeRow | null> {
  const { data, error } = await getDb()
    .from("login_challenges")
    .select("id, phone, code, expires_at, verified_at, used_at, dropped_at")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (error) throw new Error(`Loading a login challenge failed: ${error.message}`);
  return data as ChallengeRow | null;
}

/** The code this browser is still logging in with, if any. */
export async function currentCode(
  token: string | undefined,
): Promise<ShownCode | null> {
  if (!token) return null;
  const row = await findChallenge(token);
  // The clock is read after the query, which pages need with Cache
  // Components.
  if (!row || stateOf(row, Date.now()) === "expired") return null;
  return shownFrom(row);
}

/**
 * A code for a browser, and the token for its cookie; busy, when too many
 * codes are waiting across everyone; the seconds to wait, when this browser
 * was shown a new code moments ago; or the minutes to wait, when its IP has
 * asked for too many lately.
 */
export type OpenedChallenge =
  | { token: string; shown: ShownCode }
  | { busy: true }
  | { waitSeconds: number }
  | { ipWaitMinutes: number };

/** Why open_login_challenge opened nothing, and when to try again. */
type Refusal = { refused: "ip" | "browser"; retry_at: string };

/**
 * The code for this browser to show for `phone` (E.164): its current one
 * for that number while it's still usable, so reloading /login keeps the
 * same code; otherwise a new code with a new token for its cookie. `token`
 * (the browser's cookie) names the browser by its last code. A new code
 * drops that one if it wasn't texted in yet, whatever its number, so a
 * browser has one live code; one already texted in stays for the browser
 * to pick up. Other browsers' codes for the number stay too, up to five
 * live ones. Returns busy instead of going over the cap across everyone,
 * and the wait instead of a new code within 30 seconds of this browser's
 * last one, or past 10 new codes in 10 minutes from `client` (see
 * clientKey; null when unknown). Clears out old challenges first.
 */
export async function openChallenge(
  token: string | undefined,
  phone: string,
  client: string | null,
  now = Date.now(),
): Promise<OpenedChallenge> {
  const db = getDb();
  if (token) {
    const row = await findChallenge(token);
    if (row && row.phone === phone && stateOf(row, now) !== "expired") {
      return { token, shown: shownFrom(row) };
    }
  }

  // Once a challenge's claim window has passed, nothing can use it.
  const { error: cleanupError } = await db
    .from("login_challenges")
    .delete()
    .lt("expires_at", new Date(now - CLAIM_WINDOW_MS).toISOString());
  if (cleanupError) {
    throw new Error(`Clearing old login challenges failed: ${cleanupError.message}`);
  }

  const { count, error: countError } = await db
    .from("login_challenges")
    .select("id", { count: "exact", head: true })
    .is("verified_at", null)
    .is("dropped_at", null)
    .gt("expires_at", new Date(now).toISOString());
  if (countError) {
    throw new Error(`Counting login challenges failed: ${countError.message}`);
  }
  if ((count ?? 0) >= MAX_OPEN_CHALLENGES) return { busy: true };

  // The limits per IP and per browser, dropping the browser's last code and
  // the number's oldest past its ceiling, and saving the new one are one
  // database call that takes turns per IP, browser and number, so requests
  // at the same moment can't get past a limit (see open_login_challenge in
  // 0026_login_challenges_per_browser.sql). Only a keyed hash of the IP is
  // stored.
  const expiresAt = new Date(now + CODE_TTL_MS).toISOString();
  const previousTokenHash = token ? hashToken(token) : null;
  const ipHash = client ? keyedHash("login-ip", client) : null;
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const newToken = randomBytes(32).toString("base64url");
    const code = newCode();
    const { data, error } = await db.rpc("open_login_challenge", {
      p_token_hash: hashToken(newToken),
      p_previous_token_hash: previousTokenHash,
      p_ip_hash: ipHash,
      p_phone: phone,
      p_code: code,
      p_now: new Date(now).toISOString(),
      p_expires_at: expiresAt,
      p_cooldown_ms: REQUEST_COOLDOWN_MS,
      p_ip_limit: IP_REQUEST_LIMIT,
      p_ip_window_ms: IP_REQUEST_WINDOW_MS,
      p_phone_limit: MAX_LIVE_CODES_PER_PHONE,
    });
    if (!error) {
      const refusal = data as Refusal | null;
      if (refusal === null) {
        return { token: newToken, shown: { code, expiresAt, phone } };
      }
      const retryAt = Date.parse(refusal.retry_at);
      return refusal.refused === "ip"
        ? { ipWaitMinutes: minutesUntil(retryAt, now) }
        : { waitSeconds: secondsUntil(retryAt, now) };
    }
    // 23505: an unused challenge already has this code. Pick another.
    if (error.code !== "23505") {
      throw new Error(`Saving a login challenge failed: ${error.message}`);
    }
  }
  throw new Error("No free login code after several tries");
}

/** Whole seconds from `now` until `at`: at least 1, at most the cooldown. */
function secondsUntil(at: number, now: number): number {
  const seconds = Math.ceil((at - now) / 1000);
  return Math.min(Math.max(seconds, 1), REQUEST_COOLDOWN_MS / 1000);
}

/** Whole minutes from `now` until `at`: at least 1, at most the IP window. */
function minutesUntil(at: number, now: number): number {
  const minutes = Math.ceil((at - now) / 60_000);
  return Math.min(Math.max(minutes, 1), IP_REQUEST_WINDOW_MS / 60_000);
}

/**
 * Drops this browser's code if it hasn't been texted in yet, for when its
 * person wants to use a different number. Only the token's holder can do
 * this. The row is marked dropped rather than deleted, so it still counts
 * toward its IP's limit: dropping codes and asking again can't get an IP
 * any more of them.
 */
export async function forgetChallenge(
  token: string | undefined,
  now = Date.now(),
): Promise<void> {
  if (!token) return;
  const { error } = await getDb()
    .from("login_challenges")
    .update({ dropped_at: new Date(now).toISOString() })
    .eq("token_hash", hashToken(token))
    .is("verified_at", null)
    .is("dropped_at", null);
  if (error) throw new Error(`Dropping a login challenge failed: ${error.message}`);
}

/** What picking up a login found: the handle it's for, or why not. */
export type Claim = { handle: string } | { state: "waiting" | "expired" };

/**
 * Trades this browser's texted-in challenge for the number that texted it.
 * Each challenge is picked up at most once, and only with the token from
 * the browser it was shown in.
 */
export async function claimChallenge(
  token: string | undefined,
  now = Date.now(),
): Promise<Claim> {
  if (!token) return { state: "expired" };
  const row = await findChallenge(token);
  if (!row) return { state: "expired" };
  const state = stateOf(row, now);
  if (state !== "verified") return { state };

  const { data, error } = await getDb()
    .from("login_challenges")
    .update({ used_at: new Date(now).toISOString() })
    .eq("id", row.id)
    .is("used_at", null)
    .select("phone");
  if (error) throw new Error(`Using a login challenge failed: ${error.message}`);
  // Another request from this browser picked it up first.
  if (data.length === 0) return { state: "expired" };
  return { handle: (data[0] as { phone: string }).phone };
}

/**
 * Marks the open challenge showing `code` as texted in, if `handle` (the
 * sender) is the number it was opened for. Returns false when no challenge
 * is waiting on that code for that sender: the code is wrong, has expired,
 * was dropped for a newer one, was already texted in, or came from another
 * number or an iMessage email. A challenge texted from the wrong sender is
 * left as it was, so its own number can still use it.
 */
export async function verifyLoginCode(
  code: string,
  handle: string,
  now = Date.now(),
): Promise<boolean> {
  const at = new Date(now).toISOString();
  const { data, error } = await getDb()
    .from("login_challenges")
    .update({ verified_at: at })
    .eq("code", code)
    .eq("phone", handle)
    .is("verified_at", null)
    .is("dropped_at", null)
    .gt("expires_at", at)
    .select("id");
  if (error) throw new Error(`Checking a login code failed: ${error.message}`);
  return data.length > 0;
}

// "482913", "login 482913" or "log in 482913". The whole text must be the
// command: case, extra spaces and end punctuation are ignored.
const LOGIN_CODE_PATTERN = /^(?:log ?in )?(\d{6})$/;

/** The login code a text sends in, if it's a login-code command. */
export function loginCodeCommand(text: string | null): string | null {
  const normalized = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "");
  return LOGIN_CODE_PATTERN.exec(normalized)?.[1] ?? null;
}

export const LOGGED_IN_REPLY =
  "You're logged in to TraderTexts in the browser that showed this code. Only text codes from your own screen: if someone else gave you this one, they're now logged in as you.";

/**
 * Added to the login reply for someone whose texts are off, whether they
 * texted STOP or turned them off at /settings.
 */
export const TEXTS_OFF_NOTE =
  "Your texts are off, so you won't get any other texts from TraderTexts, alerts included, until you text START or turn them back on in your settings.";

/**
 * The reply to a code that matches no waiting login for its sender. It's
 * the same whatever the reason, so a text doesn't reveal whether a code is
 * waiting for some other number.
 */
export function invalidCodeReply(): string {
  // Vercel sets this to the production domain, without a scheme.
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const where = host ? `at https://${host}/login` : "on the TraderTexts login page";
  return `That login code isn't valid or has expired. Get a new one ${where}.`;
}

/**
 * Logs in the browser showing the code if a newly received text is one, and
 * tells the sender either way. Returns whether it was a login code.
 */
export async function answerLoginCodeCommand(text: NewInboundText): Promise<boolean> {
  const code = loginCodeCommand(text.body);
  if (!code) return false;

  const verified = await verifyLoginCode(code, text.from);
  // A login is confirmed even to someone whose texts are off: they just asked
  // for it, and the reply reminds them their texts are off. A refused code
  // isn't, so the opt-out guard stops that reply.
  const textsOff = verified && (await isOptedOut(text.from));
  await replyInConversation({
    to: text.from,
    ...(verified && { sendWhileOptedOut: "login reply" as const }),
    conversationId: text.conversationId,
    text: !verified
      ? invalidCodeReply()
      : textsOff
        ? `${LOGGED_IN_REPLY} ${TEXTS_OFF_NOTE}`
        : LOGGED_IN_REPLY,
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `login-${text.messageId}`,
  });
  return true;
}
