import "server-only";

import { answerHelpCommand } from "./help-command";
import type { NewInboundText } from "./inbound-texts";
import { answerAlertCommand, answerListAlertsCommand } from "./price-alerts";
import { answerPriceCommand } from "./price-commands";
import { answerTokenCommand } from "./token-commands";
import { answerShowWatchlistCommand, answerWatchlistCommand } from "./watchlists";

/**
 * Runs the command a newly received text asks for, if any: the list of
 * commands ("help"), setting a price alert ("alert btc 50000"), listing
 * your pending alerts ("alerts"), saving, listing, deleting or renaming
 * watchlists ("watchlist tech btc eth", "watchlists", "delete watchlist
 * tech", "rename watchlist tech to stocks"), a Robinhood Chain token's
 * market cap (a contract address), a price lookup ("btc"), or showing one
 * of your watchlists (its name, "tech"). Each
 * command matches only a whole text and no text matches two of them (a
 * watchlist can't be named after another command), so the order doesn't
 * decide which one answers. Showing a watchlist goes last because it's the
 * only one that needs a database query to tell. Group chats are left alone.
 */
export async function answerTextCommand(text: NewInboundText): Promise<void> {
  if (text.isGroup) return;
  if (await answerHelpCommand(text)) return;
  if (await answerAlertCommand(text)) return;
  if (await answerListAlertsCommand(text)) return;
  if (await answerWatchlistCommand(text)) return;
  if (await answerTokenCommand(text)) return;
  if (await answerPriceCommand(text)) return;
  await answerShowWatchlistCommand(text);
}
