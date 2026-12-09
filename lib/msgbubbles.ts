import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { isOptedOut } from "./opt-outs";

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

// The code msgbubbles refuses a send to someone who opted out with (on shared
// numbers), which the opt-out guard reuses.
const RECIPIENT_OPTED_OUT = "recipient_opted_out";

/**
 * A text the opt-out guard refused because its recipient opted out. It
 * carries msgbubbles' own code for that, so callers handle it the same way
 * whether this app or msgbubbles (on a shared number) refused the send.
 */
export class OptedOutError extends MsgbubblesError {
  constructor() {
    super(409, RECIPIENT_OPTED_OUT, "The recipient opted out of texts, so nothing was sent.");
    this.name = "OptedOutError";
  }
}

/** Whether a send failed because its recipient opted out. */
export function isOptedOutError(error: unknown): boolean {
  return error instanceof MsgbubblesError && error.code === RECIPIENT_OPTED_OUT;
}

/**
 * The only texts that may go to someone who opted out: replies to HELP,
 * which carriers expect answered regardless, the one confirmation of their
 * STOP, and the reply to a login code they texted in.
 */
export type OptedOutException = "help reply" | "opt-out confirmation" | "login reply";

/**
 * The opt-out guard: throws an OptedOutError if `to` opted out (texted
 * STOP, or turned texts off at /settings), unless the text is one of the
 * exceptions. Every send function here calls it before anything goes to
 * msgbubbles, so any new way of texting people must use them rather than
 * the API directly.
 */
async function guardOptOut(to: string, exception?: OptedOutException): Promise<void> {
  if (exception) return;
  if (await isOptedOut(to)) throw new OptedOutError();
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
 * texting twice. Throws an OptedOutError if `to` opted out.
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
  await guardOptOut(to);
  return postMessage({ to, from_handle: appPhoneNumber(), text }, idempotencyKey);
}

/**
 * Replies in an existing conversation, on the same channel (iMessage, SMS or
 * WhatsApp) and from the same number the conversation already uses. `to` is
 * the person the conversation is with, for the opt-out guard: this throws an
 * OptedOutError if they opted out, unless `sendWhileOptedOut` says the reply
 * is one of the texts they may still get.
 */
export async function replyInConversation({
  conversationId,
  to,
  text,
  idempotencyKey,
  sendWhileOptedOut,
}: {
  conversationId: string;
  to: string;
  text: string;
  idempotencyKey: string;
  sendWhileOptedOut?: OptedOutException;
}): Promise<SentMessage> {
  await guardOptOut(to, sendWhileOptedOut);
  return postMessage({ conversation_id: conversationId, text }, idempotencyKey);
}

// How long the typing indicator may hold up a ready reply.
const TYPING_TIMEOUT_MS = 3_000;

// TODO: Send the price-alert command's replies through this too, once that
// command lands on main.
/**
 * Replies in a conversation with text that takes a moment to work out (a
 * price lookup, say), showing the typing bubble while `compose` runs. The
 * bubble is best-effort: if msgbubbles refuses it (SMS threads can't show
 * one), fails, or is slow, the reply goes out anyway. `to` is the person the
 * conversation is with: if they opted out, this throws an OptedOutError
 * before showing the bubble.
 */
export async function replyWhileTyping({
  conversationId,
  to,
  compose,
  idempotencyKey,
}: {
  conversationId: string;
  to: string;
  compose: () => Promise<string>;
  idempotencyKey: string;
}): Promise<SentMessage> {
  await guardOptOut(to);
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
  // This checks the guard again, in case they texted STOP meanwhile.
  return replyInConversation({ conversationId, to, text, idempotencyKey });
}

/**
 * Shows the typing bubble in a conversation. It expires on the recipient's
 * device by itself, so there's no need to turn it off. Only replyWhileTyping
 * shows it, after the opt-out guard.
 */
async function showTyping(
  conversationId: string,
  signal?: AbortSignal,
): Promise<void> {
  await post(
    `/chats/${encodeURIComponent(conversationId)}/typing`,
    { typing: true },
    { signal },
  );
}

// Only the send functions above call this, after the opt-out guard.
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

// Images people text in. message.received only flags has_attachments: the
// message object lists its attachments' ids, and each attachment's metadata
// carries a signed url, good for about an hour, to download it from
// (https://docs.msgbubbles.com/attachments).

/** An attachment on a text someone sent, as GET /v1/attachments/:id describes it. */
export type Attachment = {
  id: string;
  mimeType: string | null;
  sizeBytes: number | null;
  url: string | null;
};

// How many of a text's attachments are looked at to find an image, and how
// long each msgbubbles request, and the download, may take.
const MAX_ATTACHMENTS_CHECKED = 3;
const ATTACHMENT_TIMEOUT_MS = 10_000;

/**
 * The first image attached to a text this number received, or null if
 * none of its first few attachments is an image. Throws if msgbubbles
 * can't be asked.
 */
export async function findImageAttachment(messageId: string): Promise<Attachment | null> {
  const body = await get(
    `/messages/${encodeURIComponent(messageId)}`,
    AbortSignal.timeout(ATTACHMENT_TIMEOUT_MS),
  );
  const { data } = JSON.parse(body) as { data?: { attachments?: unknown } };
  // The docs say the message object lists attachment ids; take an id
  // whether an entry is the id itself or an object carrying one.
  const ids = (Array.isArray(data?.attachments) ? data.attachments : [])
    .map((entry: unknown) =>
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string"
          ? (entry as { id: string }).id
          : null,
    )
    .filter((id): id is string => id !== null)
    .slice(0, MAX_ATTACHMENTS_CHECKED);

  for (const id of ids) {
    const attachment = await getAttachment(id);
    if (attachment.mimeType?.startsWith("image/")) return attachment;
  }
  return null;
}

/** An attachment's metadata, with a freshly signed download url. */
async function getAttachment(id: string): Promise<Attachment> {
  const body = await get(
    `/attachments/${encodeURIComponent(id)}`,
    AbortSignal.timeout(ATTACHMENT_TIMEOUT_MS),
  );
  const { data } = JSON.parse(body) as { data?: Record<string, unknown> };
  return {
    id,
    mimeType: typeof data?.mime_type === "string" ? data.mime_type.toLowerCase() : null,
    sizeBytes:
      typeof data?.size_bytes === "number" && Number.isFinite(data.size_bytes)
        ? data.size_bytes
        : null,
    url: typeof data?.url === "string" ? data.url : null,
  };
}

/** Why an attachment wasn't downloaded. */
export class AttachmentDownloadError extends Error {
  readonly reason: "too-large" | "not-an-image" | "refused" | "failed";

  constructor(reason: AttachmentDownloadError["reason"], message: string) {
    super(message);
    this.name = "AttachmentDownloadError";
    this.reason = reason;
  }
}

// msgbubbles signs each download url, but its docs don't say which host
// they're on ("https://…signed…"), so this allows msgbubbles.com and its
// subdomains, plus any hostnames listed in MSGBUBBLES_ATTACHMENT_HOSTS
// (comma-separated) for storage it signs urls on. A url anywhere else, over
// plain http, or redirecting off these hosts is refused before it's
// fetched, so nothing can point the server at another address.
function isAttachmentHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "msgbubbles.com" || host.endsWith(".msgbubbles.com")) return true;
  return (process.env.MSGBUBBLES_ATTACHMENT_HOSTS ?? "")
    .split(",")
    .some((allowed) => allowed.trim().toLowerCase() === host);
}

const MAX_REDIRECTS = 3;

/**
 * Downloads an attachment from its signed url: https on an attachment host
 * only, image content types only, at most `maxBytes`, within a timeout.
 * Throws an AttachmentDownloadError otherwise.
 */
export async function downloadAttachment(
  attachment: Attachment,
  { maxBytes }: { maxBytes: number },
): Promise<Buffer> {
  if (attachment.sizeBytes !== null && attachment.sizeBytes > maxBytes) {
    throw new AttachmentDownloadError("too-large", "The attachment is too large");
  }
  if (!attachment.url) {
    throw new AttachmentDownloadError("failed", "The attachment has no download url");
  }

  const signal = AbortSignal.timeout(ATTACHMENT_TIMEOUT_MS);
  let url = attachment.url;
  for (let redirects = 0; ; redirects++) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new AttachmentDownloadError("refused", "The attachment url isn't a url");
    }
    if (parsed.protocol !== "https:" || !isAttachmentHost(parsed.hostname)) {
      // The host isn't personal, and seeing it is how to allow a new one.
      console.warn(`Refused an attachment url on ${parsed.protocol}//${parsed.hostname}`);
      throw new AttachmentDownloadError("refused", "The attachment url isn't on an attachment host");
    }

    let response: Response;
    try {
      response = await fetch(parsed, { redirect: "manual", signal });
    } catch (error) {
      throw new AttachmentDownloadError("failed", `Downloading the attachment failed: ${error}`);
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (redirects >= MAX_REDIRECTS) {
        throw new AttachmentDownloadError("failed", "The attachment url redirected too often");
      }
      // Checked like the first url at the top of the loop.
      url = new URL(location, parsed).toString();
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new AttachmentDownloadError("failed", `Downloading the attachment got ${response.status}`);
    }

    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!type?.startsWith("image/")) {
      await response.body.cancel();
      throw new AttachmentDownloadError("not-an-image", "The attachment isn't an image");
    }
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > maxBytes) {
      await response.body.cancel();
      throw new AttachmentDownloadError("too-large", "The attachment is too large");
    }
    return readAtMost(response.body, maxBytes);
  }
}

/** A response body's bytes, refusing it once it's over `maxBytes`. */
async function readAtMost(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new AttachmentDownloadError("too-large", "The attachment is too large");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof AttachmentDownloadError) throw error;
    throw new AttachmentDownloadError("failed", `Downloading the attachment failed: ${error}`);
  }
  return Buffer.concat(chunks);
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
  return responseBody(response);
}

/** GETs from the msgbubbles API and returns the response body. */
async function get(path: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${requireEnv("MSGBUBBLES_API_KEY")}` },
    signal,
  });
  return responseBody(response);
}

/** A msgbubbles API response's body, or a MsgbubblesError if it failed. */
async function responseBody(response: Response): Promise<string> {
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
