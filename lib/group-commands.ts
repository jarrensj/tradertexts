import "server-only";

import { groupsLink } from "./group-texts";
import {
  joinGroup,
  leaveGroup,
  MAX_GROUPS,
  MAX_MEMBERS,
  MAX_REQUESTS_PER_PERSON,
  myGroups,
  type JoinResult,
  type LeaveResult,
  type MyGroups,
} from "./groups";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation } from "./msgbubbles";

/**
 * A text as the group commands read it: lowercase, single spaces, no quotes
 * (people copy "join degens" from the invite with its quotes, and no group
 * name has one) and no end punctuation.
 */
function tidy(text: string | null): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/["'“”‘’]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[\s.!?]+$/, "")
    .trim();
}

// "join degens", "leave degens": the word and one more, the group's name.
// No other command starts with either word.
const JOIN_PATTERN = /^join (\S+)$/;
const LEAVE_PATTERN = /^leave (\S+)$/;

/** The group name a text asks to join, if it's a join command. */
export function joinCommand(text: string | null): string | null {
  return JOIN_PATTERN.exec(tidy(text))?.[1] ?? null;
}

/** The group name a text asks to leave, if it's a leave command. */
export function leaveCommand(text: string | null): string | null {
  return LEAVE_PATTERN.exec(tidy(text))?.[1] ?? null;
}

// "groups", "my groups", "list groups", "show me my groups": the same verbs
// as listing alerts and watchlists.
const LIST_PATTERN = /^(?:(?:list|show|see|view|check|get)(?: me)? )?(?:my )?groups$/;

/** Whether a text asks for the sender's groups. */
export function listGroupsCommand(text: string | null): boolean {
  return LIST_PATTERN.test(tidy(text));
}

const NO_USERNAME = () =>
  `Pick a username first, at ${groupsLink("/settings")}. It's how people in a group see you, instead of your number.`;
const CHANGED = "That changed just now. Try again.";

/** The reply to "join <name>". */
export function joinReply(result: JoinResult): string {
  switch (result.status) {
    case "joined":
      return `You're in ${result.slug}. Its alerts will come here. Text "leave ${result.slug}" to leave.`;
    case "requested":
      return `Asked to join ${result.slug}. Its owner or an admin has to approve you, and you'll get a text if they do.`;
    case "already-active":
      return `You're already in ${result.slug}.`;
    case "already-requested":
      return `You've already asked to join ${result.slug}. Its owner or an admin has to approve you.`;
    case "no-group":
    case "no-invite":
      return `There's no group called "${result.slug}". Check the name and try again.`;
    case "not-now":
      return `You can't ask to join ${result.slug} again yet. Try again in a few days.`;
    case "group-full":
      return `${result.slug} is full: a group can have up to ${MAX_MEMBERS} people.`;
    case "requests-full":
      return `${result.slug} has too many requests waiting. Try again later.`;
    case "no-username":
      return NO_USERNAME();
    case "too-many-groups":
      return `You're in ${MAX_GROUPS} groups, the most at once. Leave one first. Text "groups" to see yours.`;
    case "too-many-requests":
      return `You have ${MAX_REQUESTS_PER_PERSON} requests to join waiting, the most at once. Wait for an answer, or withdraw one with "leave" and its name.`;
    case "changed":
      return CHANGED;
  }
}

/** The reply to "leave <name>". */
export function leaveReply(result: LeaveResult): string {
  switch (result.status) {
    case "left":
      return `You left ${result.slug}. You won't get its alerts any more.`;
    case "declined":
      return `Declined the invite to ${result.slug}. You won't get texts from it.`;
    case "withdrawn":
      return `Withdrew your request to join ${result.slug}.`;
    case "owner":
      return `You own ${result.slug}, so you can't leave it. You can delete it at ${groupsLink(`/groups/${result.slug}`)}.`;
    case "not-in":
      return `You're not in a group called "${result.slug}". Text "groups" to see yours.`;
    case "changed":
      return CHANGED;
  }
}

/** The reply to "groups": the sender's groups, invites and requests. */
export function listGroupsReply({ groups, invites, requests }: MyGroups): string {
  if (groups.length + invites.length + requests.length === 0) {
    return `You're not in any groups. Make one at ${groupsLink()}, or text "join" and a group's name to ask to join it.`;
  }
  const lines: string[] = [];
  if (groups.length > 0) {
    lines.push("Your groups:");
    for (const { slug, role, requests: waiting } of groups) {
      const notes = [
        ...(role === "member" ? [] : [role]),
        ...(waiting > 0 ? [waiting === 1 ? "1 request" : `${waiting} requests`] : []),
      ];
      lines.push(`- ${slug}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`);
    }
  }
  if (invites.length > 0) {
    lines.push("Invites:");
    for (const { slug, invitedBy } of invites) {
      lines.push(`- ${slug}${invitedBy ? `, from @${invitedBy}` : ""}. Text "join ${slug}" to join.`);
    }
  }
  if (requests.length > 0) {
    lines.push("Waiting for approval:");
    for (const { slug } of requests) lines.push(`- ${slug}`);
  }
  return lines.join("\n");
}

/**
 * Joins, leaves or lists the sender's groups if a newly received text asks
 * to. Returns whether it was one of those commands.
 */
export async function answerGroupCommand(text: NewInboundText): Promise<boolean> {
  const reply = (body: string, kind: string) =>
    replyInConversation({
      conversationId: text.conversationId,
      to: text.from,
      text: body,
      // One reply per inbound text, even if this runs twice.
      idempotencyKey: `group-${kind}-${text.messageId}`,
    });

  const join = joinCommand(text.body);
  if (join) {
    await reply(joinReply(await joinGroup(text.from, join)), "join");
    return true;
  }
  const leave = leaveCommand(text.body);
  if (leave) {
    await reply(leaveReply(await leaveGroup(text.from, leave)), "leave");
    return true;
  }
  if (listGroupsCommand(text.body)) {
    await reply(listGroupsReply(await myGroups(text.from)), "list");
    return true;
  }
  return false;
}
