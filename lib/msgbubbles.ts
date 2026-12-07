import "server-only";

// msgbubbles sends iMessage, SMS and WhatsApp from one number through one REST
// API. Docs: https://docs.msgbubbles.com
const API_URL = "https://api.msgbubbles.com/v1";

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
  const response = await fetch(`${API_URL}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${requireEnv("MSGBUBBLES_API_KEY")}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      to,
      from_handle: requireEnv("MSGBUBBLES_PHONE_NUMBER"),
      text,
    }),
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
  const { data } = JSON.parse(body) as { data: SentMessage };
  return { id: data.id, status: data.status };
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
