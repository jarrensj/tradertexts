import "server-only";

import { getDb } from "./supabase";

// A person's profile, what friends will see of them, keyed by the handle
// their login session holds. Callers pass the handle from
// getSessionHandle(), or a text's sender to answer them, never one from a
// form, so nobody can read or change someone else's profile.

/** The username `handle` has set, or null if they haven't picked one. */
export async function getUsername(handle: string): Promise<string | null> {
  const { data, error } = await getDb()
    .from("profiles")
    .select("username")
    .eq("handle", handle)
    .maybeSingle();
  if (error) throw new Error(`Loading a username failed: ${error.message}`);
  return (data as { username: string } | null)?.username ?? null;
}

/**
 * Sets `handle`'s username, already checked by checkUsername, in one
 * upsert. Returns "taken" when someone else has it: the unique constraint
 * decides, so two people saving the same name at once can't both get it.
 * The name `handle` had before is free for anyone once this saves.
 */
export async function setUsername(
  handle: string,
  username: string,
): Promise<"saved" | "taken"> {
  const { error } = await getDb()
    .from("profiles")
    .upsert(
      { handle, username, updated_at: new Date().toISOString() },
      { onConflict: "handle" },
    );
  if (!error) return "saved";
  // 23505: another profile has this username.
  if (error.code === "23505") return "taken";
  throw new Error(`Saving a username failed: ${error.message}`);
}
