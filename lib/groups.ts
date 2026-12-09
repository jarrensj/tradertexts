import "server-only";

import { checkSlug } from "./group-slugs";
import { getUsername } from "./profiles";
import { getDb } from "./supabase";

// Groups. Every function takes the acting person's handle from their login
// session, never from a form, and checks what they may do itself, so pages
// and Server Functions can't do more than that person may. Nothing here
// returns a handle to show: people are named by username.

/** Groups one person can own. */
export const MAX_OWNED_GROUPS = 5;

type Group = { id: number; slug: string; owner_handle: string };

// ---------- reading ----------

async function findGroup(slug: string): Promise<Group | null> {
  const { data, error } = await getDb()
    .from("groups")
    .select("id, slug, owner_handle")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(`Loading a group failed: ${error.message}`);
  return data as Group | null;
}

/** Someone's groups, as /groups lists them. */
export type MyGroups = {
  groups: { slug: string }[];
};

/** The groups `handle` owns, by name. */
export async function myGroups(handle: string): Promise<MyGroups> {
  const { data, error } = await getDb()
    .from("groups")
    .select("slug")
    .eq("owner_handle", handle)
    .order("slug");
  if (error) throw new Error(`Loading someone's groups failed: ${error.message}`);
  return { groups: data as { slug: string }[] };
}

/** A group as /groups/[slug] shows it to one person. */
export type GroupPage = {
  slug: string;
  /** Whether the person looking owns it. */
  owner: boolean;
};

/** A group as `handle` may see it, or null if there's no such group. */
export async function groupPage(handle: string, slug: string): Promise<GroupPage | null> {
  const group = await findGroup(slug);
  if (!group) return null;
  return { slug: group.slug, owner: group.owner_handle === handle };
}

// ---------- creating and deleting ----------

export type CreateResult =
  | { status: "created"; slug: string }
  | { status: "refused"; reason: string }
  | { status: "no-username" }
  | { status: "taken"; slug: string }
  | { status: "too-many-owned" };

/** Makes a group named `typed` with `handle` as its owner. */
export async function createGroup(handle: string, typed: string): Promise<CreateResult> {
  // Groups are for sharing with people by username, never by number.
  if (!(await getUsername(handle))) return { status: "no-username" };
  const checked = checkSlug(typed);
  if ("error" in checked) return { status: "refused", reason: checked.error };
  const { slug } = checked;

  const db = getDb();
  const { count, error: countError } = await db
    .from("groups")
    .select("id", { count: "exact", head: true })
    .eq("owner_handle", handle);
  if (countError) throw new Error(`Counting groups failed: ${countError.message}`);
  if ((count ?? 0) >= MAX_OWNED_GROUPS) return { status: "too-many-owned" };

  const { error } = await db.from("groups").insert({ slug, owner_handle: handle });
  // 23505: another group has this name. The unique constraint decides, so
  // two people making the same name at once can't both get it.
  if (error?.code === "23505") return { status: "taken", slug };
  if (error) throw new Error(`Creating a group failed: ${error.message}`);
  return { status: "created", slug };
}

/**
 * Deletes a group if `handle` owns it and `confirm` is its name typed
 * again.
 */
export async function deleteGroup(
  handle: string,
  slug: string,
  confirm: string,
): Promise<"deleted" | "forbidden" | "mismatch"> {
  const group = await findGroup(slug);
  if (!group || group.owner_handle !== handle) return "forbidden";
  if (confirm.trim().toLowerCase() !== group.slug) return "mismatch";
  const { data, error } = await getDb()
    .from("groups")
    .delete()
    .eq("id", group.id)
    .eq("owner_handle", handle)
    .select("id");
  if (error) throw new Error(`Deleting a group failed: ${error.message}`);
  return data.length > 0 ? "deleted" : "forbidden";
}
