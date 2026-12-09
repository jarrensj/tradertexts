"use server";

import { randomUUID } from "node:crypto";
import { hasSiteAccess } from "@/lib/access";
import { MsgbubblesError, sendText } from "@/lib/msgbubbles";
import { parseRecipient } from "@/lib/recipient";

export type SendState = {
  /** Bumped on every submission so the form remounts with these values. */
  attempt: number;
  to: string;
  text: string;
  result?:
    | { ok: true; to: string; messageId: string; status: string }
    | { ok: false; error: string };
};

const INVALID_RECIPIENT =
  "Enter a US number like (201) 555-0123, a number starting with + and its country code, or an iMessage email.";

// Friendlier wording for the msgbubbles errors someone can act on.
const ERROR_MESSAGES: Record<string, string> = {
  invalid_handle: INVALID_RECIPIENT,
  // From the opt-out guard, or from msgbubbles on a shared number.
  recipient_opted_out:
    "Not sent: they've opted out of TraderTexts texts (they texted STOP or turned texts off in their settings). They can text START to opt back in.",
  rate_limited: "Too many texts too quickly. Wait a minute and try again.",
  monthly_quota_exceeded: "The monthly texting allowance is used up.",
  device_offline: "The sending phone is offline right now. Try again shortly.",
  unavailable: "msgbubbles is unavailable right now. Try again shortly.",
};

export async function sendTextAction(
  previous: SendState,
  formData: FormData,
): Promise<SendState> {
  const to = String(formData.get("to") ?? "").trim();
  const text = String(formData.get("text") ?? "").trim();
  const attempt = previous.attempt + 1;
  const fail = (error: string): SendState => ({
    attempt,
    to,
    text,
    result: { ok: false, error },
  });

  if (!(await hasSiteAccess())) return fail("Enter the site password first.");
  if (!to) return fail("Enter a phone number or iMessage email.");
  const recipient = parseRecipient(to);
  if (!recipient) return fail(INVALID_RECIPIENT);
  if (!text) return fail("Write a message.");

  try {
    const message = await sendText({
      to: recipient.handle,
      text,
      idempotencyKey: randomUUID(),
    });
    // Keep the recipient for a follow-up text; clear the message.
    return {
      attempt,
      to,
      text: "",
      result: {
        ok: true,
        to: recipient.display,
        messageId: message.id,
        status: message.status,
      },
    };
  } catch (error) {
    if (error instanceof MsgbubblesError) {
      const friendly = error.code ? ERROR_MESSAGES[error.code] : undefined;
      return fail(friendly ?? `msgbubbles couldn't send it: ${error.message}`);
    }
    console.error("Sending a text failed", error);
    return fail("Something went wrong sending that text.");
  }
}
