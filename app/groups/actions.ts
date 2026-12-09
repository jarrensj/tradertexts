"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { deleteGroupAlert } from "@/lib/group-alerts";
import {
  createGroup,
  deleteGroup,
  inviteMember,
  joinGroup,
  leaveGroup,
  manageMember,
  MAX_GROUPS,
  MAX_INVITES_PER_DAY,
  MAX_MEMBERS,
  MAX_OPEN_INVITES,
  MAX_OWNED_GROUPS,
  MAX_REQUESTS_PER_PERSON,
  type MemberAction,
} from "@/lib/groups";
import { getSessionHandle } from "@/lib/session";

/**
 * What a form on /groups or a group's page did, for it to show: a message,
 * and what was typed so a refused entry stays in the field to fix.
 */
export type GroupFormState = { ok: boolean; message: string; typed?: string };

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const CHANGED = "That changed while you were looking. Reload the page and try again.";
const FORBIDDEN = "Only the group's owner and admins can do that.";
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
// and acts as that person only. The group and any member row come from the
// form, but lib/groups checks the person's role in that group itself, so a
// forged field can't do more than they may. Logged out, they go to /login.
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
    case "too-many-groups":
      return refused(`You're in ${MAX_GROUPS} groups, the most at once. Leave one first.`);
  }
}

/**
 * Accepts an invite ("accept"), or asks to join a group by name ("join"),
 * which accepts an invite if there is one.
 */
export async function joinAction(
  _previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const typed = field(form, "slug");
  const slug = slugField(form);
  const handle = await requireHandle(slug);
  const echo = typed.length <= MAX_ECHO ? typed : "";
  if (!typed.trim()) return { ok: false, message: "Enter a group's name.", typed: echo };
  const refused = (message: string) => ({ ok: false, message, typed: echo });
  if (!slug) return refused(`There's no group called “${typed.trim()}”.`);

  let result;
  try {
    result = await joinGroup(handle, slug, { inviteOnly: field(form, "intent") === "accept" });
  } catch (error) {
    console.error("Joining a group failed", error);
    return refused(TRY_AGAIN);
  }
  switch (result.status) {
    case "joined":
      refresh();
      return { ok: true, message: `You're in ${result.slug}. Its alerts will come by text.`, typed: "" };
    case "requested":
      refresh();
      return {
        ok: true,
        message: `Asked to join ${result.slug}. Its owner or an admin has to approve you, and you'll get a text if they do.`,
        typed: "",
      };
    case "already-active":
      return refused(`You're already in ${result.slug}.`);
    case "already-requested":
      return refused(`You've already asked to join ${result.slug}.`);
    case "no-group":
      return refused(`There's no group called “${result.slug}”.`);
    case "no-invite":
      refresh();
      return refused(`That invite to ${result.slug} isn't open any more.`);
    case "not-now":
      return refused(`You can't ask to join ${result.slug} again yet. Try again in a few days.`);
    case "group-full":
      return refused(`${result.slug} is full: a group can have up to ${MAX_MEMBERS} people.`);
    case "requests-full":
      return refused(`${result.slug} has too many requests waiting. Try again later.`);
    case "no-username":
      return refused("Pick a username in Settings first.");
    case "too-many-groups":
      return refused(`You're in ${MAX_GROUPS} groups, the most at once. Leave one first.`);
    case "too-many-requests":
      return refused(
        `You have ${MAX_REQUESTS_PER_PERSON} requests to join waiting, the most at once. Wait for an answer, or withdraw one.`,
      );
    case "changed":
      return refused(CHANGED);
  }
}

/** Leaves a group ("leave"), declines its invite ("decline") or withdraws a request ("withdraw"). */
export async function leaveAction(
  _previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const slug = slugField(form);
  const handle = await requireHandle(slug);
  const only = ({ leave: "active", decline: "invited", withdraw: "requested" } as const)[
    field(form, "intent") as "leave" | "decline" | "withdraw"
  ];
  if (!slug || !only) return { ok: false, message: CHANGED };

  let result;
  try {
    result = await leaveGroup(handle, slug, { only });
  } catch (error) {
    console.error("Leaving a group failed", error);
    return { ok: false, message: TRY_AGAIN };
  }
  switch (result.status) {
    case "left":
    case "declined":
    case "withdrawn":
      refresh();
      return {
        ok: true,
        message: {
          left: `You left ${result.slug}.`,
          declined: `Declined the invite to ${result.slug}.`,
          withdrawn: `Withdrew your request to join ${result.slug}.`,
        }[result.status],
      };
    case "owner":
      return { ok: false, message: "You own this group, so you can't leave it. You can delete it." };
    case "not-in":
    case "changed":
      refresh();
      return { ok: false, message: CHANGED };
  }
}

/** Invites someone to a group by username. */
export async function inviteAction(
  _previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const slug = slugField(form);
  const handle = await requireHandle(slug);
  const typed = field(form, "username");
  const echo = typed.length <= MAX_ECHO ? typed : "";
  const refused = (message: string) => ({ ok: false, message, typed: echo });
  if (!slug) return refused(FORBIDDEN);
  if (!typed.trim().replace(/^@/, "")) return refused("Enter their username.");

  let result;
  try {
    result = await inviteMember(handle, slug, typed);
  } catch (error) {
    console.error("Inviting someone to a group failed", error);
    return refused(TRY_AGAIN);
  }
  switch (result.status) {
    case "invited":
      refresh();
      return {
        ok: true,
        message: `Invited @${result.username}. They got a text and can join by texting back.`,
        typed: "",
      };
    case "approved":
      refresh();
      return {
        ok: true,
        message: result.texted
          ? `@${result.username} had asked to join, so they're in now. They got a text saying so.`
          : `@${result.username} had asked to join, so they're in now. Their text didn't go through.`,
        typed: "",
      };
    case "forbidden":
      return refused(FORBIDDEN);
    case "no-user":
      return refused(`Nobody has the username @${result.username}.`);
    case "self":
      return refused("You're already in this group.");
    case "already-active":
      return refused(`@${result.username} is already in this group.`);
    case "already-invited":
      return refused(`@${result.username} is already invited.`);
    case "opted-out":
      return refused(
        `@${result.username} declined or left this group, so it can't invite them again. They can ask to join.`,
      );
    case "invited-lately":
      return refused(`This group invited @${result.username} in the last day. Try again tomorrow.`);
    case "unreachable":
      return refused(`Couldn't reach @${result.username} by text.`);
    case "group-full":
      return refused(
        `This group is full: up to ${MAX_MEMBERS} people, counting open invites. Cancel an invite or remove someone first.`,
      );
    case "invites-full":
      return refused(`This group has ${MAX_OPEN_INVITES} invites waiting, the most at once. Cancel one first.`);
    case "too-many-today":
      return refused(`You've sent ${MAX_INVITES_PER_DAY} invites today, the most in a day. Try again tomorrow.`);
    case "changed":
      return refused(CHANGED);
  }
}

const MEMBER_ACTIONS: readonly MemberAction[] = [
  "approve",
  "decline",
  "cancel-invite",
  "remove",
  "make-admin",
  "make-member",
];

/**
 * An owner or admin approves or declines a request, cancels an invite,
 * removes someone, or (the owner) changes someone's role.
 */
export async function manageAction(
  _previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const slug = slugField(form);
  const handle = await requireHandle(slug);
  const action = field(form, "intent") as MemberAction;
  const id = Number(field(form, "member"));
  if (!slug || !MEMBER_ACTIONS.includes(action) || !Number.isSafeInteger(id) || id <= 0) {
    return { ok: false, message: CHANGED };
  }

  let result;
  try {
    result = await manageMember(handle, slug, id, action);
  } catch (error) {
    console.error("Managing a group member failed", error);
    return { ok: false, message: TRY_AGAIN };
  }
  switch (result.status) {
    case "done": {
      refresh();
      const name = `@${result.username}`;
      const messages: Record<MemberAction, string> = {
        approve: result.texted
          ? `Approved ${name}. They got a text saying so.`
          : `Approved ${name}. Their text didn't go through.`,
        decline: `Declined ${name}'s request.`,
        "cancel-invite": `Cancelled ${name}'s invite.`,
        remove: `Removed ${name}.`,
        "make-admin": `${name} is an admin now.`,
        "make-member": `${name} is a member now, not an admin.`,
      };
      return { ok: true, message: messages[action] };
    }
    case "forbidden":
      return { ok: false, message: FORBIDDEN };
    case "group-full":
      return { ok: false, message: `This group is full: a group can have up to ${MAX_MEMBERS} people.` };
    case "gone":
    case "changed":
      refresh();
      return { ok: false, message: CHANGED };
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

/** An owner or admin deletes one of the group's pending alerts. */
export async function deleteAlertAction(
  _previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const slug = slugField(form);
  const handle = await requireHandle(slug);
  const id = Number(field(form, "alert"));
  if (!slug || !Number.isSafeInteger(id) || id <= 0) return { ok: false, message: CHANGED };

  let result;
  try {
    result = await deleteGroupAlert(handle, slug, id);
  } catch (error) {
    console.error("Deleting a group alert failed", error);
    return { ok: false, message: TRY_AGAIN };
  }
  if (result === "forbidden") return { ok: false, message: FORBIDDEN };
  refresh();
  if (result === "gone") {
    return { ok: false, message: "That alert isn't waiting any more. It may have just gone off." };
  }
  return { ok: true, message: `Deleted the ${result.summary} alert.` };
}
