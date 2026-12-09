import "server-only";

import { answerHelpCommand } from "./help-command";
import type { NewInboundText } from "./inbound-texts";
import { answerLoginCodeCommand } from "./login-challenges";
import { isOptedOutError } from "./msgbubbles";
import { answerOptOutCommand } from "./opt-out-commands";
import { isOptedOut } from "./opt-outs";
import { answerAlertCommand, answerListAlertsCommand } from "./price-alerts";
import { answerPriceCommand } from "./price-commands";
import { answerOverTextLimit } from "./text-limit";
import { answerTokenCommand } from "./token-commands";
import { answerShowWatchlistCommand, answerWatchlistCommand } from "./watchlists";

/**
 * Runs the command a newly received text asks for, if any: opting out or
 * back in ("stop", "start"), a code from the website's login page
 * ("482913"), the list of commands ("help"), setting a price alert ("alert
 * btc 50000"), listing your pending alerts ("alerts"), saving, listing,
 * deleting or renaming watchlists ("watchlist tech btc eth", "watchlists",
 * "delete watchlist tech", "rename watchlist tech to stocks"), a Robinhood
 * Chain token's market cap (a contract address), a price lookup ("btc"), or
 * showing one of your watchlists (its name, "tech"). Each command matches
 * only a whole text and no text matches two of them (a watchlist can't be
 * named after another command), so the order doesn't decide which one
 * answers; login codes go early anyway, so nothing added later can swallow
 * one. Showing a watchlist goes last because it's the only one that needs a
 * database query to tell.
 *
 * Someone who opted out gets only HELP answered and START acted on, and can
 * still log in on the website with a code; its reply reminds them their
 * texts are off. Their other texts are saved but do nothing. Group chats are
 * left alone, STOP included: the app never texts them, and a STOP there is
 * likelier meant for the people in it. Opting out takes a STOP texted to the
 * app directly.
 *
 * Someone who sent more than 60 texts in the last hour gets one text saying
 * so, then only STOP and START acted on until they're back under (see
 * text-limit.ts), so they can't log in by text meanwhile either. Their
 * texts are still saved.
 */
export async function answerTextCommand(text: NewInboundText): Promise<void> {
  if (text.isGroup) return;
  try {
    if (await answerOptOutCommand(text)) return;
    // After STOP and START, which carriers require to always work, and
    // before everything else, HELP and login codes included.
    if (await answerOverTextLimit(text)) return;
    // Before the opt-out check, so someone who texted STOP can still log in
    // on the website (to turn texts back on, say).
    if (await answerLoginCodeCommand(text)) return;
    if (await answerHelpCommand(text)) return;
    // Every send checks for an opt-out too. Checking once here also skips
    // the work behind a reply that can't go out: price lookups, and saving
    // alerts or watchlists.
    if (await isOptedOut(text.from)) return;
    if (await answerAlertCommand(text)) return;
    if (await answerListAlertsCommand(text)) return;
    if (await answerWatchlistCommand(text)) return;
    if (await answerTokenCommand(text)) return;
    if (await answerPriceCommand(text)) return;
    await answerShowWatchlistCommand(text);
  } catch (error) {
    // They opted out while this was being answered, or msgbubbles refused
    // the reply because they opted out on a shared number. Nothing to send.
    if (isOptedOutError(error)) return;
    throw error;
  }
}
