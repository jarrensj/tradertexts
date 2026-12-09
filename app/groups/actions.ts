"use server";

import { redirect } from "next/navigation";
import { createGroup, deleteGroup, MAX_OWNED_GROUPS } from "@/lib/groups";
import { getSessionHandle } from "@/lib/session";

/**
 * What a form on /groups or a group's page did, for it to show: a message,
 * and what was typed so a refused entry stays in the field to fix.
 */
export type GroupFormState = { ok: boolean; message: string; typed?: string };

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
// Long enough for any name worth fixing; a huge paste isn't sent back.
const MAX_ECHO = 100;

/** A form field's value, or "" if it's missing or not text. */
function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** A group name from a form, if it's shaped like one; it's checked again. */
function slugField(form: FormData): string | null {
  const slug = field(form, "slug").trim().toLowerCase();
  return /^[a-z0-9_-]{1,20}$/.test(slug) ? slug : null;
}

// Every action reads the session itself (each can be POSTed to directly)
// and acts as that person only. The group comes from the form, but
// lib/groups checks that the person owns it itself, so a forged field can't
// do more than they may. Logged out, they go to /login.
async function requireHandle(slug: string | null): Promise<string> {
  const handle = await getSessionHandle();
  if (!handle) redirect(`/login?from=${slug ? `/groups/${slug}` : "/groups"}`);
  return handle;
}

/** Makes a group, then opens its page. */
export async function createGroupAction(
  _previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const handle = await requireHandle(null);
  const typed = field(form, "slug");
  const echo = typed.length <= MAX_ECHO ? typed : "";
  let result;
  try {
    result = await createGroup(handle, typed);
  } catch (error) {
    console.error("Creating a group failed", error);
    return { ok: false, message: TRY_AGAIN, typed: echo };
  }
  if (result.status === "created") redirect(`/groups/${result.slug}`);
  const refused = (message: string) => ({ ok: false, message, typed: echo });
  switch (result.status) {
    case "refused":
      return refused(result.reason);
    case "no-username":
      return refused("Pick a username in Settings first.");
    case "taken":
      return refused(`There's already a group called “${result.slug}”. Pick another name.`);
    case "too-many-owned":
      return refused(`You own ${MAX_OWNED_GROUPS} groups, the most at once. Delete one first.`);
  }
}

/** The owner deletes a group, after typing its name to confirm. */
export async function deleteGroupAction(
  _previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const slug = slugField(form);
  const handle = await requireHandle(slug);
  const typed = field(form, "confirm");
  const echo = typed.length <= MAX_ECHO ? typed : "";
  if (!slug) return { ok: false, message: "Only the group's owner can delete it." };

  let result;
  try {
    result = await deleteGroup(handle, slug, typed);
  } catch (error) {
    console.error("Deleting a group failed", error);
    return { ok: false, message: TRY_AGAIN, typed: echo };
  }
  if (result === "deleted") redirect("/groups");
  return {
    ok: false,
    message: result === "mismatch" ? `Type ${slug} to delete it.` : "Only the group's owner can delete it.",
    typed: echo,
  };
}
