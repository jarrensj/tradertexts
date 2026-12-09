import { after } from "next/server";
import { saveInboundText } from "@/lib/inbound-texts";
import {
  verifyWebhookSignature,
  WEBHOOK_SIGNATURE_HEADER,
} from "@/lib/msgbubbles";
import { saveOptOutEvent } from "@/lib/opt-outs";
import { answerTextCommand } from "@/lib/text-commands";

/**
 * msgbubbles' webhook. Saves texts people send to the app's number and
 * answers commands ("btc", "alert btc 50000", "alerts", a token address,
 * "stop"), and records opt-outs and opt-ins msgbubbles reports from shared
 * numbers; other events are acknowledged and ignored. Any 2xx acknowledges
 * a delivery; anything else makes msgbubbles retry it (up to 8 times over
 * about a day).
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

  let text;
  try {
    if (await saveOptOutEvent(payload)) return new Response(null, { status: 204 });
    text = await saveInboundText(payload);
  } catch (error) {
    console.error("Handling a msgbubbles event failed", error);
    return new Response("Failed", { status: 500 });
  }

  // msgbubbles wants an answer within 10 seconds, so commands (price
  // lookups, replies) run after responding. Only a newly saved text gets a
  // reply, so a redelivery doesn't run its command again.
  if (text) {
    const newText = text;
    after(() =>
      answerTextCommand(newText).catch((error) =>
        console.error("Answering a text command failed", error),
      ),
    );
  }
  return new Response(null, { status: 204 });
}
