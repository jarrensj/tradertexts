import { saveInboundText } from "@/lib/inbound-texts";
import {
  verifyWebhookSignature,
  WEBHOOK_SIGNATURE_HEADER,
} from "@/lib/msgbubbles";

/**
 * msgbubbles' webhook. Saves texts people send to the app's number; other
 * events are acknowledged and ignored. Any 2xx acknowledges a delivery;
 * anything else makes msgbubbles retry it (up to 8 times over about a day).
 */
export async function POST(request: Request) {
  // The signature covers the exact bytes sent, so read them before parsing.
  const rawBody = await request.text();
  if (
    !verifyWebhookSignature(rawBody, request.headers.get(WEBHOOK_SIGNATURE_HEADER))
  ) {
    return new Response("Invalid signature", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  try {
    await saveInboundText(payload);
  } catch (error) {
    console.error("Handling a msgbubbles event failed", error);
    return new Response("Failed", { status: 500 });
  }
  return new Response(null, { status: 204 });
}
