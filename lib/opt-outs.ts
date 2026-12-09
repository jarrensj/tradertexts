import "server-only";

import { parsePhoneNumberFromString } from "libphonenumber-js";
import { getDb } from "./supabase";

// Who has opted out of texts, by texting STOP or by turning texts off on
// /settings. While someone has, msgbubbles.ts's opt-out guard refuses every
// text to them except the one confirming their STOP, replies to HELP and
// login confirmations. On this app's dedicated number a STOP arrives as an
// ordinary text and msgbubbles doesn't block later sends, so keeping this
// list is up to the app (https://docs.msgbubbles.com/messages#opt-outs).

// Words that opt out of texts, or back in. The whole text must be one of
// them: case and surrounding whitespace and punctuation are ignored ("Stop.",
// "UNSUBSCRIBE!"), but "stop the alerts" and "stopwatch" don't count. The
// opt-out words are the carriers' standard ones plus "revoke" and "opt out",
// which the FCC's consent-revocation rule (47 CFR 64.1200(a)(10)) and
// msgbubbles' own list for shared numbers include.
const OPT_OUT_WORDS = new Set([
  "stop",
  "stopall",
  "unsubscribe",
  "cancel",
  "end",
  "quit",
  "revoke",
  "opt out",
  "optout",
]);
const OPT_IN_WORDS = new Set(["start", "unstop", "yes"]);

/** Whether a text opts out of texts (STOP) or back in (START). */
export type OptOutKeyword = "opt-out" | "opt-in";

/** The opt-out or opt-in a text asks for, if it's one of those words. */
export function optOutKeyword(text: string | null): OptOutKeyword | null {
  const word = (text ?? "")
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    // "opt-out" and "opt  out" are "opt out".
    .replace(/[\s_-]+/g, " ");
  if (OPT_OUT_WORDS.has(word)) return "opt-out";
  if (OPT_IN_WORDS.has(word)) return "opt-in";
  return null;
}

/**
 * A handle as opt-outs are kept and looked up: a phone number in E.164 (US
 * is assumed without a country code, as when texting), anything else (an
 * iMessage email) lowercase. So a STOP from a number blocks a text to it
 * however /send's form writes it, and one from an email blocks it in any
 * case.
 */
export function optOutHandle(handle: string): string {
  const value = handle.trim();
  if (!value.includes("@")) {
    const phone = parsePhoneNumberFromString(value, "US");
    if (phone) return phone.number;
  }
  return value.toLowerCase();
}

/** Whether `handle` has opted out of texts. */
export async function isOptedOut(handle: string): Promise<boolean> {
  const { data, error } = await getDb()
    .from("opt_outs")
    .select("handle")
    .eq("handle", optOutHandle(handle))
    .maybeSingle();
  if (error) throw new Error(`Checking for an opt-out failed: ${error.message}`);
  return data !== null;
}

// Handles per lookup, so the request's URL stays short.
const LOOKUP_BATCH = 100;

/** Which of these handles have opted out, in optOutHandle's form. */
export async function optedOutHandles(handles: string[]): Promise<Set<string>> {
  const keys = [...new Set(handles.map(optOutHandle))];
  const optedOut = new Set<string>();
  for (let start = 0; start < keys.length; start += LOOKUP_BATCH) {
    const { data, error } = await getDb()
      .from("opt_outs")
      .select("handle")
      .in("handle", keys.slice(start, start + LOOKUP_BATCH));
    if (error) throw new Error(`Loading opt-outs failed: ${error.message}`);
    for (const { handle } of data as { handle: string }[]) optedOut.add(handle);
  }
  return optedOut;
}

/**
 * Where an opt-out came from: "text", a STOP texted to this app's number;
 * "web", texts turned off on /settings; "msgbubbles", msgbubbles reporting
 * one from a shared number.
 */
type OptOutSource = "text" | "web" | "msgbubbles";

/**
 * Opts `handle` out. Returns whether this did, or false if they already had
 * (a repeated STOP changes nothing). `at` is when they opted out, if not now.
 */
export async function optOut(
  handle: string,
  { source, at }: { source: OptOutSource; at?: string },
): Promise<boolean> {
  const db = getDb();
  const key = optOutHandle(handle);
  const { data, error } = await db
    .from("opt_outs")
    .upsert(
      { handle: key, source, ...(at ? { opted_out_at: at } : {}) },
      { onConflict: "handle", ignoreDuplicates: true },
    )
    // A skipped duplicate returns no row.
    .select("handle");
  if (error) throw new Error(`Saving an opt-out failed: ${error.message}`);
  if (data.length > 0) return true;

  if (source !== "msgbubbles") {
    // They'd opted out on a shared number. Now that they've opted out here
    // too, a START on a shared number no longer undoes it (see
    // optInFromMsgbubbles).
    const { error: updateError } = await db
      .from("opt_outs")
      .update({ source })
      .eq("handle", key)
      .eq("source", "msgbubbles");
    if (updateError) throw new Error(`Updating an opt-out failed: ${updateError.message}`);
  }
  return false;
}

/**
 * Opts `handle` back in, after they texted START to this app or turned
 * texts on at /settings. Either undoes an opt-out from any source. Returns
 * when they had opted out (an ISO time), or null if they hadn't.
 */
export async function optIn(handle: string): Promise<string | null> {
  const { data, error } = await getDb()
    .from("opt_outs")
    .delete()
    .eq("handle", optOutHandle(handle))
    .select("opted_out_at");
  if (error) throw new Error(`Deleting an opt-out failed: ${error.message}`);
  return (data as { opted_out_at: string }[])[0]?.opted_out_at ?? null;
}

/**
 * Opts `handle` back in after msgbubbles reported a START on a shared number
 * at `at`. That only undoes an opt-out msgbubbles reported, and not one newer
 * than the START (events can arrive out of order), so it never undoes a STOP
 * texted to this app's own number or texts turned off on /settings.
 */
async function optInFromMsgbubbles(handle: string, at: string): Promise<void> {
  const { error } = await getDb()
    .from("opt_outs")
    .delete()
    .eq("handle", optOutHandle(handle))
    .eq("source", "msgbubbles")
    .lte("opted_out_at", at);
  if (error) throw new Error(`Deleting an opt-out failed: ${error.message}`);
}

/** An ISO time from an event, if it's a valid one. */
function eventTime(value: unknown): string | undefined {
  return typeof value === "string" && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
}

/**
 * Records a verified webhook event if it's msgbubbles reporting an opt-out
 * (conversation.opted_out) or opt-in (conversation.opted_in) on one of the
 * account's shared numbers, and returns whether it was. msgbubbles blocks
 * sends from shared numbers itself, but an opt-out there covers the person,
 * not just that number, and doesn't block this app's dedicated number, so
 * it's kept here too (https://docs.msgbubbles.com/webhooks). Recording is
 * idempotent, so a redelivery is harmless.
 */
export async function saveOptOutEvent(payload: unknown): Promise<boolean> {
  if (!payload || typeof payload !== "object") return false;
  const event = payload as Record<string, unknown>;
  if (event.type !== "conversation.opted_out" && event.type !== "conversation.opted_in") {
    return false;
  }
  // `from` is the person who opted out or in.
  if (typeof event.from !== "string") return false;

  if (event.type === "conversation.opted_out") {
    await optOut(event.from, { source: "msgbubbles", at: eventTime(event.opted_out_at) });
  } else {
    await optInFromMsgbubbles(
      event.from,
      eventTime(event.opted_in_at) ?? new Date().toISOString(),
    );
  }
  return true;
}
