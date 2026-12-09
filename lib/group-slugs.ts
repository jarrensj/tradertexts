import "server-only";

import { helpCommand } from "./help-command";
import { loginCodeCommand } from "./login-challenges";
import { priceCommand } from "./price-commands";
import { tokenCommand } from "./token-commands";

// A group's name, its slug: what people text ("join degens") and what starts
// every text sent on the group's behalf ("degens · @whale: …"). One word of
// letters, digits, - or _, stored lowercase. supabase/migrations/
// 0013_groups.sql checks the same format.
const SLUG = /^[a-z0-9_-]{1,20}$/;
export const MAX_SLUG_LENGTH = 20;

// Words a group can't be named, so group commands stay unambiguous and no
// group passes as the app. Commands and words kept for them (as watchlist
// names refuse them), "me", "when" and "if" (so "alert <group> btc 50000"
// never reads as "alert me btc 50000"), carriers' opt-out words, and names
// that would look official in front of a text. Coins, stock tickers, help
// words and login codes are refused through their parsers, so new ones stay
// off-limits without a change here.
const RESERVED_SLUGS = new Set([
  "alert",
  "alerts",
  "watchlist",
  "watchlists",
  "delete",
  "remove",
  "join",
  "leave",
  "group",
  "groups",
  "me",
  "when",
  "if",
  "stop",
  "stopall",
  "start",
  "unstop",
  "cancel",
  "end",
  "quit",
  "unsubscribe",
  "admin",
  "official",
  "support",
  "security",
  "staff",
  "system",
  "team",
  "msgbubbles",
]);

/** A slug to save, or why the typed name can't be one. */
export type CheckedSlug = { slug: string } | { error: string };

/**
 * The group name someone typed, ready to save: trimmed and lowercase. Or, if
 * it can't name a group, a message saying why.
 */
export function checkSlug(typed: string): CheckedSlug {
  const name = typed.trim();
  if (name === "") return { error: "Enter a name for the group." };
  if (/\s/.test(name)) {
    return { error: "Group names are one word, with no spaces, like “degens”." };
  }
  if (name.length > MAX_SLUG_LENGTH) {
    return { error: `Group names can be at most ${MAX_SLUG_LENGTH} characters.` };
  }
  // Checked as typed, so no letter outside a to z can turn into one when
  // lowercased.
  if (!/^[a-z0-9_-]+$/i.test(name)) {
    return { error: "Use only letters a to z, numbers, - and _." };
  }

  const slug = name.toLowerCase();
  const coin = priceCommand(slug);
  if (coin) {
    return {
      error: `“${slug}” gets the ${coin.name} price by text, so it can't name a group. Pick another name.`,
    };
  }
  if (
    RESERVED_SLUGS.has(slug) ||
    slug.replaceAll(/[-_]/g, "").includes("tradertexts") ||
    helpCommand(slug) ||
    tokenCommand(slug) ||
    loginCodeCommand(slug)
  ) {
    return {
      error: `“${slug}” is a command or reserved word, so it can't name a group. Pick another name.`,
    };
  }
  return { slug };
}

/**
 * Whether a word read from a text (already lowercase) could name a group:
 * the right format and not refused. Whether a group has that name takes a
 * database query.
 */
export function isGroupSlug(word: string): boolean {
  return SLUG.test(word) && "slug" in checkSlug(word);
}
