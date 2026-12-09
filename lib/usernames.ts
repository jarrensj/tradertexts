// Usernames: how friends will find each other, to add to groups, without
// knowing each other's phone numbers. So a username must never be, or hold,
// a phone number or an email address.

/** The most digits a username can have: fewer than any phone number. */
export const MAX_DIGITS = 6;

// Names that would pass as the app, its staff, or a whole group, or that
// name the site's pages. supabase/migrations/0012_profiles.sql refuses the
// same list.
const RESERVED = new Set([
  "admin",
  "administrator",
  "mod",
  "moderator",
  "owner",
  "root",
  "staff",
  "sysadmin",
  "system",
  "team",
  "official",
  "support",
  "help",
  "helpdesk",
  "security",
  "noreply",
  "all",
  "everyone",
  "here",
  "group",
  "groups",
  "member",
  "members",
  "account",
  "alerts",
  "api",
  "gate",
  "inbox",
  "login",
  "logout",
  "profile",
  "settings",
  "signup",
  "username",
  "watchlists",
  "msgbubbles",
  "anonymous",
  "bot",
  "null",
  "undefined",
]);

/** A username to save, or why the typed one can't be. */
export type CheckedUsername = { username: string } | { error: string };

/**
 * The username someone typed, ready to save: trimmed, without a leading @,
 * and lowercase. Or, if it can't be one, a message saying why. Saved names
 * are one word with no @, which pages and texts show as "@name".
 */
export function checkUsername(typed: string): CheckedUsername {
  const name = typed.trim().replace(/^@/, "");
  if (name === "") return { error: "Enter a username." };

  // Before the format, so these get the reason that matters, not just
  // "letters, numbers and underscores".
  if (name.includes("@")) {
    return {
      error:
        "That looks like an email address. Usernames can't be one, so yours never gives away how to reach you.",
    };
  }
  if ((name.match(/[0-9]/g)?.length ?? 0) > MAX_DIGITS) {
    return {
      error: `That looks like a phone number. Use ${MAX_DIGITS} digits or fewer, so your username never gives away your number.`,
    };
  }

  if (name.length < 3) return { error: "Usernames need at least 3 characters." };
  if (name.length > 20) return { error: "Usernames can be at most 20 characters." };
  // Checked on the name as typed, so no letter outside a to z can turn into
  // one when lowercased.
  if (!/^[a-z0-9_]+$/i.test(name)) {
    return {
      error: "Use only letters a to z, numbers and underscores (_), with no spaces.",
    };
  }
  if (!/^[a-z]/i.test(name)) return { error: "Start your username with a letter." };

  const username = name.toLowerCase();
  if (username.replaceAll("_", "").includes("tradertexts")) {
    return {
      error: "Usernames can't include “tradertexts”, so nobody can pass as the app.",
    };
  }
  if (RESERVED.has(username)) {
    return { error: `“${username}” is reserved. Pick another username.` };
  }
  return { username };
}
