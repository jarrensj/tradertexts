import "server-only";

import { createHash, randomBytes, randomInt } from "node:crypto";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";
import { isOptedOut } from "./opt-outs";
import { getDb } from "./supabase";

// Logging in on the web by text. Someone types their phone number on /login
// and is shown a 6-digit code; they text it to the app's number from that
// phone; the browser that showed it then picks up a session for that number.
// The app never texts first: typing a number sends nothing. Only a text from
// the typed number can use the code. The browser holds a random token in an
// httpOnly cookie, and the table keeps only the token's hash, so the code
// alone, or a copy of the table, can't claim a login. A number has one live
// code at a time, and a new one at most every 30 seconds.

/** How long a shown code can be texted in. */
const CODE_TTL_MS = 10 * 60 * 1000;
/** How long after a code is texted in its browser can still pick it up. */
const CLAIM_WINDOW_MS = 10 * 60 * 1000;
/**
 * Codes waiting to be texted in, across everyone, past which /login stops
 * handing out new ones, so a flood of requests can't fill the table. Dropped
 * codes count until they'd have expired, so dropping codes can't get around
 * it.
 */
const MAX_OPEN_CHALLENGES = 500;
/**
 * How soon after a code was asked for a number, by any browser, the next one
 * can be. Each new code drops the number's last one, so this is also how
 * often typing someone's number can cancel the code on their screen.
 */
const REQUEST_COOLDOWN_MS = 30 * 1000;
/** Tries at a code no open challenge already has. */
const CODE_ATTEMPTS = 5;
/**
 * How long after a code was asked for a number a bare 6-digit text from it
 * still reads as a login code: the code's lifetime, then a claim window
 * more, so a code texted in late still hears it expired. That's as long as
 * cleanup keeps the challenge. Past that, it's just a number.
 */
const LOGIN_EXPECTED_MS = CODE_TTL_MS + CLAIM_WINDOW_MS;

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
 * codes are waiting across everyone; or the seconds to wait, when a code was
 * asked for this number moments ago.
 */
export type OpenedChallenge =
  | { token: string; shown: ShownCode }
  | { busy: true }
  | { waitSeconds: number };

/**
 * The code for this browser to show for `phone` (E.164): its current one
 * for that number while it's still usable, so reloading /login keeps the
 * same code and a browser holds one at a time; otherwise a new code with a
 * new token for its cookie. A browser switching numbers gives up the code it
 * had. A new code drops the number's last one if that wasn't texted in yet,
 * so a number has one live code; one already texted in stays for its
 * browser to pick up. Returns busy instead of going over the cap, and the
 * wait instead of a new code within 30 seconds of the number's last one.
 * Clears out old challenges first.
 */
export async function openChallenge(
  token: string | undefined,
  phone: string,
  now = Date.now(),
): Promise<OpenedChallenge> {
  const db = getDb();
  if (token) {
    const row = await findChallenge(token);
    if (row && stateOf(row, now) !== "expired") {
      if (row.phone === phone) return { token, shown: shownFrom(row) };
      await forgetChallenge(token, now);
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
    .gt("expires_at", new Date(now).toISOString());
  if (countError) {
    throw new Error(`Counting login challenges failed: ${countError.message}`);
  }
  if ((count ?? 0) >= MAX_OPEN_CHALLENGES) return { busy: true };

  // The cooldown, dropping the number's last code and saving the new one
  // are one database call that takes turns per number, so requests at the
  // same moment can't leave two live codes (see open_login_challenge in
  // 0008_login_challenges.sql).
  const expiresAt = new Date(now + CODE_TTL_MS).toISOString();
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const newToken = randomBytes(32).toString("base64url");
    const code = newCode();
    const { data: lastAskedAt, error } = await db.rpc("open_login_challenge", {
      p_token_hash: hashToken(newToken),
      p_phone: phone,
      p_code: code,
      p_now: new Date(now).toISOString(),
      p_expires_at: expiresAt,
      p_cooldown_ms: REQUEST_COOLDOWN_MS,
    });
    if (!error) {
      if (lastAskedAt === null) {
        return { token: newToken, shown: { code, expiresAt, phone } };
      }
      const nextAt = Date.parse(lastAskedAt as string) + REQUEST_COOLDOWN_MS;
      return { waitSeconds: secondsUntil(nextAt, now) };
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

/**
 * Drops this browser's code if it hasn't been texted in yet, for when its
 * person wants to use a different number. Only the token's holder can do
 * this. The row is marked dropped rather than deleted, so the number's
 * cooldown still counts it: dropping a code and asking again can't get a
 * number a new code any sooner.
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

/**
 * Whether `handle` (the sender) asked for a login code lately (see
 * LOGIN_EXPECTED_MS), whatever became of it.
 */
async function loginExpected(handle: string, now = Date.now()): Promise<boolean> {
  const { data, error } = await getDb()
    .from("login_challenges")
    .select("id")
    .eq("phone", handle)
    .gt("created_at", new Date(now - LOGIN_EXPECTED_MS).toISOString())
    .limit(1);
  if (error) throw new Error(`Looking up recent login codes failed: ${error.message}`);
  return data.length > 0;
}

// "482913", "login 482913" or "log in 482913". The whole text must be the
// command: case, extra spaces and end punctuation are ignored.
const LOGIN_CODE_PATTERN = /^(log ?in )?(\d{6})$/;

/** A login code a text sends in, and whether it's the code alone. */
export type LoginCodeCommand = { code: string; bare: boolean };

/**
 * The login code a text sends in, if it reads as a login-code command. A
 * bare code is only answered while its sender is logging in (see
 * answerLoginCodeCommand), but it's parsed the same either way, so a
 * watchlist can never be named like one.
 */
export function loginCodeCommand(text: string | null): LoginCodeCommand | null {
  const normalized = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "");
  const match = LOGIN_CODE_PATTERN.exec(normalized);
  return match ? { code: match[2], bare: !match[1] } : null;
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
 * tells the sender either way. A bare code that logs nothing in is only
 * answered if its sender asked for a code lately; otherwise it's just a
 * number, and isn't a login code. "login 482913" is always answered.
 * Returns whether it was a login code.
 */
export async function answerLoginCodeCommand(text: NewInboundText): Promise<boolean> {
  const command = loginCodeCommand(text.body);
  if (!command) return false;

  const verified = await verifyLoginCode(command.code, text.from);
  // Only a code that didn't log in takes this lookup: one that did had a
  // challenge for its sender.
  if (!verified && command.bare && !(await loginExpected(text.from))) return false;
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
