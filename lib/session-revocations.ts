import "server-only";

import { optOutHandle } from "./opt-outs";
import { getDb } from "./supabase";

// "Log out everywhere" on /settings. Sessions are signed cookies with no
// server-side state (lib/session.ts), so a number's sessions are ended by
// keeping, per number, the time its sessions count from: a session issued
// before that time is logged out, wherever its cookie is. Kept in
// session_revocations under the handle in the form opt-outs use
// (optOutHandle). Someone without a row has never logged out everywhere.

/**
 * When `handle`'s sessions count from (unix milliseconds), or null if they've
 * never logged out everywhere. Throws if the lookup fails, so callers can
 * fail closed.
 */
export async function sessionsValidAfter(handle: string): Promise<number | null> {
  const { data, error } = await getDb()
    .from("session_revocations")
    .select("valid_after")
    .eq("handle", optOutHandle(handle))
    .maybeSingle();
  if (error) throw new Error(`Checking for logged-out sessions failed: ${error.message}`);
  if (!data) return null;
  const validAfter = Date.parse((data as { valid_after: string }).valid_after);
  if (Number.isNaN(validAfter)) throw new Error("A session revocation has an unreadable time");
  return validAfter;
}

/**
 * Logs `handle` out everywhere: every session issued before `now` stops
 * counting, this browser's included. The time is this server's clock, the
 * same one that stamps when sessions are issued, so the two compare
 * without any skew between the app and the database.
 */
export async function endEverySession(handle: string, now = Date.now()): Promise<void> {
  const { error } = await getDb()
    .from("session_revocations")
    .upsert(
      { handle: optOutHandle(handle), valid_after: new Date(now).toISOString() },
      { onConflict: "handle" },
    );
  if (error) throw new Error(`Logging out everywhere failed: ${error.message}`);
}
