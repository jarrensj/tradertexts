import "server-only";

import { checkSlug } from "./group-slugs";
import { forEachInBatches, handleKey, textPerson } from "./group-texts";
import { getUsername } from "./profiles";
import { getDb } from "./supabase";

// Groups and who's in them. Every function takes the acting person's handle
// from their login session or the text they sent, never from a form, and
// checks their role itself, so pages, Server Functions and text commands
// can't do more than that person may. Nothing here returns a handle to
// show: people are named by username.

/** People in one group at once, owner included. */
export const MAX_MEMBERS = 50;
/** Invites one group can have waiting. */
export const MAX_OPEN_INVITES = 20;
/** Requests to join one group that can be waiting. */
export const MAX_OPEN_REQUESTS = 20;
/** Invites one person can send in a day, across their groups. */
export const MAX_INVITES_PER_DAY = 20;
/** Groups one person can own. */
export const MAX_OWNED_GROUPS = 5;
/** Groups one person can be in, owned ones included. */
export const MAX_GROUPS = 20;
/** Requests to join one person can have waiting, across groups. */
export const MAX_REQUESTS_PER_PERSON = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after a group's invite text it can't text that person another. */
const INVITE_GAP_MS = DAY_MS;
/**
 * How long after being removed, having a request turned down or having an
 * invite cancelled, someone can't ask to join that group again. The group
 * can still invite them.
 */
const REQUEST_GAP_MS = 7 * DAY_MS;

export type Role = "owner" | "admin" | "member";
type Status = "invited" | "requested" | "active" | "left" | "removed";

type MemberRow = {
  id: number;
  group_id: number;
  handle: string;
  role: Role;
  status: Status;
  invited_by: string | null;
  invited_at: string | null;
  updated_at: string;
};
const MEMBER_COLUMNS = "id, group_id, handle, role, status, invited_by, invited_at, updated_at";

type Group = { id: number; slug: string };

/** Someone in a group, as pages list them. */
export type Person = { id: number; username: string; role: Role };

const isManager = (row: MemberRow | null): row is MemberRow =>
  row?.status === "active" && (row.role === "owner" || row.role === "admin");

// ---------- reading ----------

async function findGroup(slug: string): Promise<Group | null> {
  const { data, error } = await getDb()
    .from("groups")
    .select("id, slug")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(`Loading a group failed: ${error.message}`);
  return data as Group | null;
}

async function findMember(groupId: number, handle: string): Promise<MemberRow | null> {
  const { data, error } = await getDb()
    .from("group_members")
    .select(MEMBER_COLUMNS)
    .eq("group_id", groupId)
    .eq("handle", handle)
    .maybeSingle();
  if (error) throw new Error(`Loading a group member failed: ${error.message}`);
  return data as MemberRow | null;
}

/** How many member rows match: by group or person, and status. */
async function countMembers(
  filters: { group_id?: number; handle?: string; status: Status },
): Promise<number> {
  let query = getDb()
    .from("group_members")
    .select("id", { count: "exact", head: true })
    .eq("status", filters.status);
  if (filters.group_id !== undefined) query = query.eq("group_id", filters.group_id);
  if (filters.handle !== undefined) query = query.eq("handle", filters.handle);
  const { count, error } = await query;
  if (error) throw new Error(`Counting group members failed: ${error.message}`);
  return count ?? 0;
}

/** The usernames of these handles, by handle. Never for showing handles. */
export async function usernamesOf(handles: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(handles.filter((h): h is string => h !== null))];
  if (unique.length === 0) return new Map();
  const { data, error } = await getDb()
    .from("profiles")
    .select("handle, username")
    .in("handle", unique);
  if (error) throw new Error(`Loading usernames failed: ${error.message}`);
  return new Map(
    (data as { handle: string; username: string }[]).map((p) => [p.handle, p.username]),
  );
}

/** Whose username this is, if anyone's. */
async function handleOf(username: string): Promise<string | null> {
  const { data, error } = await getDb()
    .from("profiles")
    .select("handle")
    .eq("username", username)
    .maybeSingle();
  if (error) throw new Error(`Looking up a username failed: ${error.message}`);
  return (data as { handle: string } | null)?.handle ?? null;
}

/**
 * Moves a member row on from the state it was read in. Returns false if it
 * changed in the meantime (someone else acted first), changing nothing.
 */
async function moveMember(
  row: MemberRow,
  changes: Partial<Pick<MemberRow, "status" | "role" | "invited_by" | "invited_at">>,
): Promise<boolean> {
  const { data, error } = await getDb()
    .from("group_members")
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", row.status)
    .eq("role", row.role)
    .select("id");
  if (error) throw new Error(`Updating a group member failed: ${error.message}`);
  return data.length > 0;
}

/** Someone's groups, invites and requests, as /groups and "groups" list them. */
export type MyGroups = {
  groups: { slug: string; role: Role; requests: number }[];
  invites: { slug: string; invitedBy: string | null }[];
  requests: { slug: string }[];
};

/** The groups `handle` is in, is invited to, and has asked to join, by name. */
export async function myGroups(handle: string): Promise<MyGroups> {
  const db = getDb();
  const { data, error } = await db
    .from("group_members")
    .select(MEMBER_COLUMNS)
    .eq("handle", handle)
    .in("status", ["invited", "requested", "active"]);
  if (error) throw new Error(`Loading someone's groups failed: ${error.message}`);
  const rows = data as MemberRow[];
  if (rows.length === 0) return { groups: [], invites: [], requests: [] };

  const { data: groupData, error: groupError } = await db
    .from("groups")
    .select("id, slug")
    .in("id", rows.map((row) => row.group_id));
  if (groupError) throw new Error(`Loading groups failed: ${groupError.message}`);
  const slugs = new Map((groupData as Group[]).map((g) => [g.id, g.slug]));

  // Requests waiting in the groups they run, so the page can say so.
  const managed = rows.filter(isManager).map((row) => row.group_id);
  const waiting = new Map<number, number>();
  if (managed.length > 0) {
    const { data: requestData, error: requestError } = await db
      .from("group_members")
      .select("group_id")
      .in("group_id", managed)
      .eq("status", "requested");
    if (requestError) throw new Error(`Loading requests failed: ${requestError.message}`);
    for (const { group_id } of requestData as { group_id: number }[]) {
      waiting.set(group_id, (waiting.get(group_id) ?? 0) + 1);
    }
  }
  const inviters = await usernamesOf(
    rows.filter((row) => row.status === "invited").map((row) => row.invited_by),
  );

  const bySlug = <T extends { slug: string }>(list: T[]) =>
    list.sort((a, b) => a.slug.localeCompare(b.slug));
  const named = rows.filter((row) => slugs.has(row.group_id));
  const slug = (row: MemberRow) => slugs.get(row.group_id)!;
  return {
    groups: bySlug(
      named
        .filter((row) => row.status === "active")
        .map((row) => ({ slug: slug(row), role: row.role, requests: waiting.get(row.group_id) ?? 0 })),
    ),
    invites: bySlug(
      named
        .filter((row) => row.status === "invited")
        .map((row) => ({
          slug: slug(row),
          invitedBy: row.invited_by ? (inviters.get(row.invited_by) ?? null) : null,
        })),
    ),
    requests: bySlug(
      named.filter((row) => row.status === "requested").map((row) => ({ slug: slug(row) })),
    ),
  };
}

/** Where someone stands with a group. */
export type Standing =
  | { status: "active"; role: Role }
  | { status: "invited"; invitedBy: string | null }
  | { status: "requested" }
  | { status: "none" };

/** A group as /groups/[slug] shows it to one person. */
export type GroupPage = {
  slug: string;
  me: Standing;
  /** Everyone in it: only for people in it. */
  members: Person[];
  /** Open invites and who sent them: only for its owner and admins. */
  invites: (Person & { invitedBy: string | null })[];
  /** Requests to join: only for its owner and admins. */
  requests: Person[];
};

const ROLE_ORDER: Record<Role, number> = { owner: 0, admin: 1, member: 2 };

/**
 * A group as `handle` may see it, or null if there's no such group. People
 * outside it see only their own invite or request; members see who's in
 * it; owners and admins also see invites and requests.
 */
export async function groupPage(handle: string, slug: string): Promise<GroupPage | null> {
  const group = await findGroup(slug);
  if (!group) return null;
  const mine = await findMember(group.id, handle);
  const page: GroupPage = { slug: group.slug, me: { status: "none" }, members: [], invites: [], requests: [] };

  if (mine?.status === "invited") {
    const names = await usernamesOf([mine.invited_by]);
    page.me = {
      status: "invited",
      invitedBy: mine.invited_by ? (names.get(mine.invited_by) ?? null) : null,
    };
  } else if (mine?.status === "requested") {
    page.me = { status: "requested" };
  }
  if (mine?.status !== "active") return page;
  page.me = { status: "active", role: mine.role };

  const manager = isManager(mine);
  const { data, error } = await getDb()
    .from("group_members")
    .select(MEMBER_COLUMNS)
    .eq("group_id", group.id)
    .in("status", manager ? ["active", "invited", "requested"] : ["active"]);
  if (error) throw new Error(`Loading a group's members failed: ${error.message}`);
  const rows = data as MemberRow[];
  const names = await usernamesOf(rows.flatMap((row) => [row.handle, row.invited_by]));
  const person = (row: MemberRow): Person => ({
    id: row.id,
    // Everyone in a group has a username: joining takes one.
    username: names.get(row.handle) ?? "someone",
    role: row.role,
  });
  const byName = (a: Person, b: Person) =>
    ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.username.localeCompare(b.username);

  page.members = rows.filter((row) => row.status === "active").map(person).sort(byName);
  if (manager) {
    page.invites = rows
      .filter((row) => row.status === "invited")
      .map((row) => ({
        ...person(row),
        invitedBy: row.invited_by ? (names.get(row.invited_by) ?? null) : null,
      }))
      .sort(byName);
    page.requests = rows.filter((row) => row.status === "requested").map(person).sort(byName);
  }
  return page;
}

// ---------- creating and deleting ----------

export type CreateResult =
  | { status: "created"; slug: string }
  | { status: "refused"; reason: string }
  | { status: "no-username" }
  | { status: "taken"; slug: string }
  | { status: "too-many-owned" }
  | { status: "too-many-groups" };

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
  if ((await countMembers({ handle, status: "active" })) >= MAX_GROUPS) {
    return { status: "too-many-groups" };
  }

  // The database adds the owner's member row in the same statement.
  const { error } = await db.from("groups").insert({ slug, owner_handle: handle });
  // 23505: another group has this name. The unique constraint decides, so
  // two people making the same name at once can't both get it.
  if (error?.code === "23505") return { status: "taken", slug };
  if (error) throw new Error(`Creating a group failed: ${error.message}`);
  return { status: "created", slug };
}

/**
 * Deletes a group, with its members and invites, if `handle` owns it and
 * `confirm` is its name typed again. Members aren't texted.
 */
export async function deleteGroup(
  handle: string,
  slug: string,
  confirm: string,
): Promise<"deleted" | "forbidden" | "mismatch"> {
  const group = await findGroup(slug);
  const mine = group ? await findMember(group.id, handle) : null;
  if (!group || mine?.role !== "owner") return "forbidden";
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

// ---------- joining and leaving ----------

export type JoinResult =
  | { status: "joined" | "requested"; slug: string }
  | { status: "already-active" | "already-requested"; slug: string }
  | { status: "no-group" | "no-invite" | "not-now" | "group-full" | "requests-full"; slug: string }
  | { status: "no-username" | "too-many-groups" | "too-many-requests" | "changed" };

/**
 * `handle` joins a group: accepting its invite if they have one, otherwise
 * asking to join, for an owner or admin to approve. With `inviteOnly`, only
 * an invite is accepted.
 */
export async function joinGroup(
  handle: string,
  slug: string,
  { inviteOnly = false }: { inviteOnly?: boolean } = {},
): Promise<JoinResult> {
  // Other members will see them by username, and texts only go to people
  // with one.
  if (!(await getUsername(handle))) return { status: "no-username" };
  const group = await findGroup(slug);
  if (!group) return { status: "no-group", slug };
  const row = await findMember(group.id, handle);
  if (row?.status === "active") return { status: "already-active", slug: group.slug };

  if (row?.status === "invited") {
    if ((await countMembers({ group_id: group.id, status: "active" })) >= MAX_MEMBERS) {
      return { status: "group-full", slug: group.slug };
    }
    if ((await countMembers({ handle, status: "active" })) >= MAX_GROUPS) {
      return { status: "too-many-groups" };
    }
    if (!(await moveMember(row, { status: "active" }))) return { status: "changed" };
    return { status: "joined", slug: group.slug };
  }

  if (inviteOnly) return { status: "no-invite", slug: group.slug };
  if (row?.status === "requested") return { status: "already-requested", slug: group.slug };
  if (row?.status === "removed" && Date.parse(row.updated_at) + REQUEST_GAP_MS > Date.now()) {
    return { status: "not-now", slug: group.slug };
  }
  if ((await countMembers({ group_id: group.id, status: "active" })) >= MAX_MEMBERS) {
    return { status: "group-full", slug: group.slug };
  }
  if ((await countMembers({ handle, status: "requested" })) >= MAX_REQUESTS_PER_PERSON) {
    return { status: "too-many-requests" };
  }
  if ((await countMembers({ group_id: group.id, status: "requested" })) >= MAX_OPEN_REQUESTS) {
    return { status: "requests-full", slug: group.slug };
  }

  if (row) {
    if (!(await moveMember(row, { status: "requested" }))) return { status: "changed" };
  } else {
    const { error } = await getDb()
      .from("group_members")
      .insert({ group_id: group.id, handle, status: "requested" });
    // 23505: a row for them appeared since it was read.
    if (error?.code === "23505") return { status: "changed" };
    if (error) throw new Error(`Saving a request to join failed: ${error.message}`);
  }
  return { status: "requested", slug: group.slug };
}

export type LeaveResult =
  | { status: "left" | "declined" | "withdrawn" | "owner" | "not-in"; slug: string }
  | { status: "changed" };

/**
 * `handle` leaves a group, declines its invite, or withdraws their request,
 * whichever they have. With `only`, just that one. Owners can't leave:
 * they delete the group instead. Either way the group can't invite them
 * again; they can ask to join.
 */
export async function leaveGroup(
  handle: string,
  slug: string,
  { only }: { only?: "active" | "invited" | "requested" } = {},
): Promise<LeaveResult> {
  const group = await findGroup(slug);
  const row = group ? await findMember(group.id, handle) : null;
  if (!group || !row || (only && row.status !== only)) return { status: "not-in", slug };
  const result = (
    { active: "left", invited: "declined", requested: "withdrawn" } as const
  )[row.status as "active" | "invited" | "requested"];
  if (!result) return { status: "not-in", slug };
  if (row.role === "owner") return { status: "owner", slug: group.slug };
  if (!(await moveMember(row, { status: "left", role: "member" }))) return { status: "changed" };
  if (row.status === "active") await dropPendingAlerts(row);
  return { status: result, slug: group.slug };
}

// ---------- inviting ----------

export type InviteResult =
  | { status: "invited"; username: string }
  | { status: "approved"; username: string; texted: boolean }
  | {
      status:
        | "no-user"
        | "already-active"
        | "already-invited"
        | "opted-out"
        | "invited-lately"
        | "unreachable";
      username: string;
    }
  | {
      status: "forbidden" | "self" | "group-full" | "invites-full" | "too-many-today" | "changed";
    };

/** The text someone gets when they're invited. */
export function inviteText(inviter: string, slug: string): string {
  return `@${inviter} invited you to the "${slug}" group on TraderTexts. Text "join ${slug}" to get its alerts.`;
}

/** Today's date in UTC, "2026-12-08", for idempotency keys. */
const utcDay = () => new Date().toISOString().slice(0, 10);

/**
 * An owner or admin of a group invites someone by username. The invitee
 * gets one text, and nothing more from the group unless they join. Someone
 * who already asked to join is approved instead. Someone who declined or
 * left can't be invited again (they can ask to join), and nobody gets more
 * than one invite text a day from a group.
 */
export async function inviteMember(
  handle: string,
  slug: string,
  typed: string,
): Promise<InviteResult> {
  const group = await findGroup(slug);
  const mine = group ? await findMember(group.id, handle) : null;
  if (!group || !isManager(mine)) return { status: "forbidden" };
  const inviter = await getUsername(handle);
  if (!inviter) return { status: "forbidden" };

  const username = typed.trim().replace(/^@/, "").toLowerCase();
  const invitee = /^[a-z][a-z0-9_]{2,19}$/.test(username) ? await handleOf(username) : null;
  if (!invitee) return { status: "no-user", username };
  if (invitee === handle) return { status: "self" };

  const row = await findMember(group.id, invitee);
  if (row?.status === "active") return { status: "already-active", username };
  if (row?.status === "invited") return { status: "already-invited", username };
  if (row?.status === "requested") {
    const approved = await approve(group, row, inviter);
    return "status" in approved ? approved : { status: "approved", username, texted: approved.texted };
  }
  if (row?.status === "left") return { status: "opted-out", username };
  if (row?.invited_at && Date.parse(row.invited_at) + INVITE_GAP_MS > Date.now()) {
    return { status: "invited-lately", username };
  }

  const [active, open, sentToday] = await Promise.all([
    countMembers({ group_id: group.id, status: "active" }),
    countMembers({ group_id: group.id, status: "invited" }),
    invitesSentSince(handle, new Date(Date.now() - DAY_MS)),
  ]);
  if (active + open >= MAX_MEMBERS) return { status: "group-full" };
  if (open >= MAX_OPEN_INVITES) return { status: "invites-full" };
  if (sentToday >= MAX_INVITES_PER_DAY) return { status: "too-many-today" };

  // Text first, so a failed text leaves no invite they never heard about.
  // The key is the group, the person and the day: if saving fails after
  // the text went out, trying again doesn't text them twice.
  const texted = await textPerson({
    handle: invitee,
    text: inviteText(inviter, group.slug),
    idempotencyKey: `group-invite-${group.id}-${handleKey(invitee)}-${utcDay()}`,
  });
  if (!texted) return { status: "unreachable", username };

  const invite = {
    status: "invited" as const,
    invited_by: handle,
    invited_at: new Date().toISOString(),
  };
  if (row) {
    if (!(await moveMember(row, { ...invite, role: "member" }))) return { status: "changed" };
  } else {
    const { error } = await getDb()
      .from("group_members")
      .insert({ group_id: group.id, handle: invitee, ...invite });
    if (error?.code === "23505") return { status: "changed" };
    if (error) throw new Error(`Saving an invite failed: ${error.message}`);
  }
  return { status: "invited", username };
}

/** How many invites `handle` has sent since `since`, across groups. */
async function invitesSentSince(handle: string, since: Date): Promise<number> {
  const { count, error } = await getDb()
    .from("group_members")
    .select("id", { count: "exact", head: true })
    .eq("invited_by", handle)
    .gt("invited_at", since.toISOString());
  if (error) throw new Error(`Counting invites failed: ${error.message}`);
  return count ?? 0;
}

// ---------- managing members ----------

/** The text someone gets when their request to join is approved. */
export function approvedText(slug: string, approver: string): string {
  return `${slug} · @${approver} approved your request, so you're in. Its alerts will come here. Text "leave ${slug}" to leave.`;
}

/**
 * Approves a request to join and texts the requester (once: the key is the
 * request). They're in even if the text fails; `texted` says whether it
 * went.
 */
async function approve(
  group: Group,
  row: MemberRow,
  approver: string,
): Promise<{ texted: boolean } | { status: "group-full" | "changed" }> {
  if ((await countMembers({ group_id: group.id, status: "active" })) >= MAX_MEMBERS) {
    return { status: "group-full" };
  }
  if (!(await moveMember(row, { status: "active" }))) return { status: "changed" };
  let texted = false;
  try {
    texted = await textPerson({
      handle: row.handle,
      text: approvedText(group.slug, approver),
      idempotencyKey: `group-approved-${row.id}-${Date.parse(row.updated_at)}`,
    });
  } catch (error) {
    console.error(`Texting an approval for group ${group.id} failed`, error);
  }
  return { texted };
}

/** What owners and admins can do to someone's row on a group's page. */
export type MemberAction =
  | "approve"
  | "decline"
  | "cancel-invite"
  | "remove"
  | "make-admin"
  | "make-member";

export type ManageResult =
  | { status: "done"; username: string; texted?: boolean }
  | { status: "forbidden" | "gone" | "group-full" | "changed" };

/**
 * An owner or admin acts on one member row of their group, by its id. The
 * row must be in the same group and in the state the action needs; anyone
 * else's role is checked here, never taken from the page. Admins manage
 * members, requests and invites; only the owner removes admins or changes
 * anyone's role. Nobody acts on themselves this way: they leave.
 */
export async function manageMember(
  handle: string,
  slug: string,
  memberId: number,
  action: MemberAction,
): Promise<ManageResult> {
  const group = await findGroup(slug);
  const mine = group ? await findMember(group.id, handle) : null;
  if (!group || !isManager(mine)) return { status: "forbidden" };
  const owner = mine.role === "owner";

  const { data, error } = await getDb()
    .from("group_members")
    .select(MEMBER_COLUMNS)
    .eq("id", memberId)
    .eq("group_id", group.id)
    .maybeSingle();
  if (error) throw new Error(`Loading a group member failed: ${error.message}`);
  const row = data as MemberRow | null;
  if (!row || row.id === mine.id) return { status: "gone" };
  const names = await usernamesOf([row.handle, handle]);
  const username = names.get(row.handle) ?? "someone";
  const done = (moved: boolean): ManageResult =>
    moved ? { status: "done", username } : { status: "changed" };

  switch (action) {
    case "approve": {
      if (row.status !== "requested") return { status: "gone" };
      const approved = await approve(group, row, names.get(handle) ?? "someone");
      return "status" in approved ? approved : { status: "done", username, texted: approved.texted };
    }
    case "decline":
      if (row.status !== "requested") return { status: "gone" };
      return done(await moveMember(row, { status: "removed" }));
    case "cancel-invite":
      if (row.status !== "invited") return { status: "gone" };
      return done(await moveMember(row, { status: "removed" }));
    case "remove": {
      if (row.status !== "active" || row.role === "owner") return { status: "gone" };
      if (row.role === "admin" && !owner) return { status: "forbidden" };
      const moved = await moveMember(row, { status: "removed", role: "member" });
      if (moved) await dropPendingAlerts(row);
      return done(moved);
    }
    case "make-admin":
      if (!owner) return { status: "forbidden" };
      if (row.status !== "active" || row.role !== "member") return { status: "gone" };
      return done(await moveMember(row, { role: "admin" }));
    case "make-member": {
      if (!owner) return { status: "forbidden" };
      if (row.status !== "active" || row.role !== "admin") return { status: "gone" };
      const moved = await moveMember(row, { role: "member" });
      if (moved) await dropPendingAlerts(row);
      return done(moved);
    }
  }
}

// ---------- group alerts ----------

/**
 * Deletes the pending alerts someone set for their group once they can't
 * set its alerts any more: they left, were removed or stopped being an
 * admin. Alerts that already went off stay.
 */
async function dropPendingAlerts(row: MemberRow): Promise<void> {
  const { error } = await getDb()
    .from("price_alerts")
    .delete()
    .eq("group_id", row.group_id)
    .eq("handle", row.handle)
    .is("triggered_at", null);
  if (error) throw new Error(`Deleting someone's group alerts failed: ${error.message}`);
}

/** Where someone in a group stands, by the group's id; null if they aren't in it. */
export async function activeRole(
  handle: string,
  slug: string,
): Promise<{ groupId: number; role: Role } | null> {
  const group = await findGroup(slug);
  const mine = group ? await findMember(group.id, handle) : null;
  return group && mine?.status === "active" ? { groupId: group.id, role: mine.role } : null;
}

/** A group someone can set alerts for, as the texts about it name it. */
export type AlertingGroup = {
  id: number;
  slug: string;
  /** The setter's username. */
  setter: string;
  /** People in the group now, the setter included. */
  members: number;
};

/**
 * The group called `slug`, if `handle` can set its alerts: they're its
 * owner or an admin, and have a username. Otherwise why not.
 */
export async function groupToAlert(
  handle: string,
  slug: string,
): Promise<AlertingGroup | "no-group" | "forbidden"> {
  const group = await findGroup(slug);
  if (!group) return "no-group";
  const mine = await findMember(group.id, handle);
  const setter = isManager(mine) ? await getUsername(handle) : null;
  if (!setter) return "forbidden";
  const members = await countMembers({ group_id: group.id, status: "active" });
  return { id: group.id, slug: group.slug, setter, members };
}

/** What texting a whole group did. */
export type GroupTexts = {
  sent: number;
  /** Sends that failed; a retry with the same keys texts only these. */
  failed: number;
  /** Members with no one-to-one conversation with the app, or who texted
   * STOP, so not texted. */
  unreachable: number;
};

/**
 * Texts everyone in a group right now (but `skip`), each on their own, in
 * their own conversation, with what `compose` writes from the group's name
 * and the alerting person's username, and a key per member. Only people
 * with a username are texted. It only sends while `handle` is still the
 * group's owner or an admin: otherwise, or if the group's gone, it returns
 * null and texts nobody. A failed send is logged and the rest still go.
 */
export async function textGroup({
  groupId,
  handle,
  compose,
  key,
  skip,
}: {
  groupId: number;
  handle: string;
  compose: (from: { slug: string; setter: string }) => string;
  key: (memberId: number) => string;
  skip?: string;
}): Promise<GroupTexts | null> {
  const db = getDb();
  const { data: group, error: groupError } = await db
    .from("groups")
    .select("id, slug")
    .eq("id", groupId)
    .maybeSingle();
  if (groupError) throw new Error(`Loading a group failed: ${groupError.message}`);
  const mine = group ? await findMember(groupId, handle) : null;
  const setter = isManager(mine) ? await getUsername(handle) : null;
  if (!group || !setter) return null;

  const { data, error } = await db
    .from("group_members")
    .select("id, handle")
    .eq("group_id", groupId)
    .eq("status", "active");
  if (error) throw new Error(`Loading a group's members failed: ${error.message}`);
  const rows = data as { id: number; handle: string }[];
  const names = await usernamesOf(rows.map((row) => row.handle));
  const text = compose({ slug: (group as Group).slug, setter });

  const result: GroupTexts = { sent: 0, failed: 0, unreachable: 0 };
  await forEachInBatches(
    rows.filter((row) => names.has(row.handle) && row.handle !== skip),
    async (row) => {
      try {
        const texted = await textPerson({ handle: row.handle, text, idempotencyKey: key(row.id) });
        result[texted ? "sent" : "unreachable"]++;
      } catch (sendError) {
        console.error(`Texting group ${groupId}'s member ${row.id} failed`, sendError);
        result.failed++;
      }
    },
  );
  return result;
}
