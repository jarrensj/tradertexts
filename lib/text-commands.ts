import "server-only";

import type { NewInboundText } from "./inbound-texts";
import { answerAlertCommand } from "./price-alerts";
import { answerPriceCommand } from "./price-commands";
import { answerTokenCommand } from "./token-commands";

/**
 * Runs the command a newly received text asks for, if any: setting a price
 * alert ("alert btc 50000"), a Robinhood Chain token's market cap (a
 * contract address) or a price lookup ("btc"). Group chats are left alone.
 */
export async function answerTextCommand(text: NewInboundText): Promise<void> {
  if (text.isGroup) return;
  if (await answerAlertCommand(text)) return;
  if (await answerTokenCommand(text)) return;
  await answerPriceCommand(text);
}
