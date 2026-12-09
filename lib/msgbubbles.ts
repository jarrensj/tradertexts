import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

// msgbubbles sends iMessage, SMS and WhatsApp from one number through one REST
// API. Docs: https://docs.msgbubbles.com
const API_URL = "https://api.msgbubbles.com/v1";

/** The header msgbubbles signs each webhook delivery with. */
export const WEBHOOK_SIGNATURE_HEADER = "x-msgbubbles-signature";
// How old a signed delivery may be, so a captured one can't be replayed later.
const SIGNATURE_TOLERANCE_SECONDS = 300;

/** A failed msgbubbles request. `code` is the API's error code, if it sent one. */
export class MsgbubblesError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, code: string | undefined, message: string) {
    super(message);
    this.name = "MsgbubblesError";
    this.status = status;
    this.code = code;
  }
}

/** The parts of a msgbubbles message object this app reads. */
export type SentMessage = {
  id: string;
  status: "queued" | "sent" | "delivered" | "read" | "failed" | "unsent";
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * Texts `to` from this app's msgbubbles number. `to` is a phone number (any
 * format msgbubbles can parse; US is assumed without a country code) or an
 * iMessage email. msgbubbles picks iMessage or SMS per recipient and queues
 * the text; a repeated idempotency key returns the first send instead of
 * texting twice.
 */
export async function sendText({
  to,
  text,
  idempotencyKey,
}: {
  to: string;
  text: string;
  idempotencyKey: string;
}): Promise<SentMessage> {
  return postMessage({ to, from_handle: appPhoneNumber(), text }, idempotencyKey);
}

/**
 * Replies in an existing conversation, on the same channel (iMessage, SMS or
 * WhatsApp) and from the same number the conversation already uses.
 */
export async function replyInConversation({
  conversationId,
  text,
  idempotencyKey,
}: {
  conversationId: string;
  text: string;
  idempotencyKey: string;
}): Promise<SentMessage> {
  return postMessage({ conversation_id: conversationId, text }, idempotencyKey);
}

// How long the typing indicator may hold up a ready reply.
const TYPING_TIMEOUT_MS = 3_000;

// TODO: Send the token-address and price-alert command replies through this
// too, once those commands land on main.
/**
 * Replies in a conversation with text that takes a moment to work out (a
 * price lookup, say), showing the typing bubble while `compose` runs. The
 * bubble is best-effort: if msgbubbles refuses it (SMS threads can't show
 * one), fails, or is slow, the reply goes out anyway.
 */
export async function replyWhileTyping({
  conversationId,
  compose,
  idempotencyKey,
}: {
  conversationId: string;
  compose: () => Promise<string>;
  idempotencyKey: string;
}): Promise<SentMessage> {
  const typing = showTyping(
    conversationId,
    AbortSignal.timeout(TYPING_TIMEOUT_MS),
  ).catch((error) => {
    if (error instanceof MsgbubblesError && error.code === "unsupported") return;
    console.error("Showing the typing indicator failed", error);
  });
  const text = await compose();
  // Wait for the typing request so the bubble can't appear after the reply.
  await typing;
  return replyInConversation({ conversationId, text, idempotencyKey });
}

/**
 * Shows the typing bubble in a conversation. It expires on the recipient's
 * device by itself, so there's no need to turn it off.
 */
export async function showTyping(
  conversationId: string,
  signal?: AbortSignal,
): Promise<void> {
  await post(
    `/chats/${encodeURIComponent(conversationId)}/typing`,
    { typing: true },
    { signal },
  );
}

async function postMessage(
  message: Record<string, string>,
  idempotencyKey: string,
): Promise<SentMessage> {
  const body = await post("/messages", message, {
    headers: { "Idempotency-Key": idempotencyKey },
  });
  const { data } = JSON.parse(body) as { data: SentMessage };
  return { id: data.id, status: data.status };
}

/** POSTs JSON to the msgbubbles API and returns the response body. */
async function post(
  path: string,
  json: unknown,
  {
    headers,
    signal,
  }: { headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<string> {
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${requireEnv("MSGBUBBLES_API_KEY")}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(json),
    signal,
  });

  const body = await response.text();
  if (!response.ok) {
    const error = parseError(body);
    throw new MsgbubblesError(
      response.status,
      error.code,
      error.message ?? `msgbubbles responded ${response.status}`,
    );
  }
  return body;
}

/** The msgbubbles number this app texts from and receives texts on. */
export function appPhoneNumber(): string {
  return requireEnv("MSGBUBBLES_PHONE_NUMBER");
}

/**
 * Checks a webhook delivery's signature header, "t=<unix seconds>,v1=<hex>":
 * v1 must be the HMAC-SHA256 of "<t>.<raw body>" under the webhook's signing
 * secret, and t within the last few minutes.
 */
export function verifyWebhookSignature(
  rawBody: string,
  header: string | null,
  now = Date.now(),
): boolean {
  if (!header) return false;
  const parts = new Map(
    header.split(",").map((part) => {
      const separator = part.indexOf("=");
      return [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
    }),
  );
  const timestamp = parts.get("t");
  const signature = parts.get("v1");
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }

  const expected = createHmac("sha256", requireEnv("MSGBUBBLES_WEBHOOK_SECRET"))
    .update(`${timestamp}.${rawBody}`)
    .digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

// Errors look like { "error": "<code>", "message": "...", "request_id": "..." }.
function parseError(body: string): { code?: string; message?: string } {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object") {
      const { error, message } = parsed as Record<string, unknown>;
      return {
        code: typeof error === "string" ? error : undefined,
        message: typeof message === "string" ? message : undefined,
      };
    }
  } catch {
    // Not JSON; the status is all we have.
  }
  return {};
}
