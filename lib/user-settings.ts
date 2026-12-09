import "server-only";

import { optOutHandle } from "./opt-outs";
import { getDb } from "./supabase";

// A person's settings from /settings, kept in user_settings under their
// handle in the form opt-outs use (optOutHandle), so a texted-in handle and
// a logged-in one find the same row. Someone without a row has the
// defaults. The website passes the handle from getVerifiedSessionHandle(),
// never one from a form, so nobody can change someone else's settings.

/** A person's settings. */
export type UserSettings = {
  /**
   * Whether texting a watchlist's name also shows how much each item moved
   * since they last checked that list.
   */
  showWatchlistMoves: boolean;
};

/** The settings of someone who hasn't changed any. */
export const DEFAULT_SETTINGS: UserSettings = { showWatchlistMoves: false };

/** `handle`'s settings: one small lookup, or the defaults if they have no row. */
export async function getUserSettings(handle: string): Promise<UserSettings> {
  const { data, error } = await getDb()
    .from("user_settings")
    .select("show_watchlist_moves")
    .eq("handle", optOutHandle(handle))
    .maybeSingle();
  if (error) throw new Error(`Loading settings failed: ${error.message}`);
  if (!data) return DEFAULT_SETTINGS;
  return {
    showWatchlistMoves: (data as { show_watchlist_moves: boolean }).show_watchlist_moves,
  };
}

/** Turns showing watchlist moves on or off for `handle`, in one upsert. */
export async function setShowWatchlistMoves(handle: string, on: boolean): Promise<void> {
  const { error } = await getDb()
    .from("user_settings")
    .upsert(
      {
        handle: optOutHandle(handle),
        show_watchlist_moves: on,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "handle" },
    );
  if (error) throw new Error(`Saving settings failed: ${error.message}`);
}
