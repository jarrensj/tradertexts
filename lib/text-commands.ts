import "server-only";

import { answerGroupAlertCommand } from "./group-alerts";
import { answerGroupCommand } from "./group-commands";
import { answerHelpCommand } from "./help-command";
import type { NewInboundText } from "./inbound-texts";
import { answerLoginCodeCommand } from "./login-challenges";
import { answerAlertCommand, answerListAlertsCommand } from "./price-alerts";
import { answerPriceCommand } from "./price-commands";
import { answerTokenCommand } from "./token-commands";
import { answerShowWatchlistCommand, answerWatchlistCommand } from "./watchlists";

/**
 * Runs the command a newly received text asks for, if any: a code from the
 * website's login page ("482913"), the list of commands ("help"), setting a
 * price alert ("alert btc 50000") or one for a group you run ("alert degens
 * btc 100000"), listing your pending alerts ("alerts"), saving, listing or
 * deleting watchlists ("watchlist tech btc eth", "watchlists", "delete
 * watchlist tech"), joining, leaving or listing groups
 * ("join degens", "leave degens", "groups"), a Robinhood Chain token's
 * market cap (a contract address), a price lookup ("btc"), or showing one of
 * your watchlists (its name, "tech"). Each command matches only a whole text
 * and no text matches two of them (a watchlist can't be named after another
 * command), so the order doesn't decide which one answers; login codes go
 * first anyway, so nothing added later can swallow one. Showing a watchlist
 * goes last because it's the only one that needs a database query to tell.
 * Group chats are left alone.
 */
export async function answerTextCommand(text: NewInboundText): Promise<void> {
  if (text.isGroup) return;
  if (await answerLoginCodeCommand(text)) return;
  if (await answerHelpCommand(text)) return;
  if (await answerAlertCommand(text)) return;
  if (await answerGroupAlertCommand(text)) return;
  if (await answerListAlertsCommand(text)) return;
  if (await answerWatchlistCommand(text)) return;
  if (await answerGroupCommand(text)) return;
  if (await answerTokenCommand(text)) return;
  if (await answerPriceCommand(text)) return;
  await answerShowWatchlistCommand(text);
}
