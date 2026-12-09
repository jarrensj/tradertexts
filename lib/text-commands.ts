import "server-only";

import { answerHelpCommand } from "./help-command";
import type { NewInboundText } from "./inbound-texts";
import { answerLoginCodeCommand } from "./login-challenges";
import { answerAlertCommand, answerListAlertsCommand } from "./price-alerts";
import { answerPriceCommand } from "./price-commands";
import { answerTokenCommand } from "./token-commands";

/**
 * Runs the command a newly received text asks for, if any: a code from the
 * website's login page ("482913"), the list of commands ("help"), setting a
 * price alert ("alert btc 50000"), listing your pending alerts ("alerts"), a
 * Robinhood Chain token's market cap (a contract address) or a price lookup
 * ("btc"). Each command matches only a whole text and no text matches two
 * of them, so the order doesn't decide which one answers; login codes go
 * first anyway, so nothing added later can swallow one. Group chats are
 * left alone.
 */
export async function answerTextCommand(text: NewInboundText): Promise<void> {
  if (text.isGroup) return;
  if (await answerLoginCodeCommand(text)) return;
  if (await answerHelpCommand(text)) return;
  if (await answerAlertCommand(text)) return;
  if (await answerListAlertsCommand(text)) return;
  if (await answerTokenCommand(text)) return;
  await answerPriceCommand(text);
}
