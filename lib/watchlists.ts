import "server-only";

import {
  getDexToken,
  getUsdQuotes,
  type ChangePeriod,
  type Coin,
  type PercentChanges,
} from "./coinmarketcap";
import { helpCommand } from "./help-command";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation, replyWhileTyping } from "./msgbubbles";
import { priceCommand, priceText } from "./price-commands";
import { getDb } from "./supabase";
import { shortAddress, tokenCommand, tokenText } from "./token-commands";
import { getChangeFormat, setChangeFormat, type ChangeFormat } from "./user-settings";

/**
 * Items one watchlist can hold. Showing a list costs a CoinMarketCap credit
 * per token in it, plus one for all its coins.
 */
const MAX_ITEMS = 10;
/** Watchlists one person can have at once. */
const MAX_LISTS_PER_HANDLE = 10;

/** A watchlist name: one word of letters, digits, - or _, stored lowercase. */
const NAME = /^[a-z0-9_-]{1,20}$/;

// Words that are commands, or are kept for them, so a watchlist with one of
// these names could never be shown: alerts, watchlists, STOP and START, and
// cancelling. Anything helpCommand, priceCommand or tokenCommand accepts is
// refused too, through those parsers, so new coins and help words stay
// off-limits without a change here.
const RESERVED_NAMES = new Set([
  "alert",
  "alerts",
  "watchlist",
  "watchlists",
  "delete",
  "remove",
  "stop",
  "start",
  "cancel",
  "format", // "watchlist format both" sets how changes show
]);

/**
 * A text as the watchlist commands read it: single spaces, no surrounding
 * space or end punctuation. Case is kept, so token addresses keep theirs.
 */
function tidy(text: string | null): string {
  return (text ?? "")
    .replace(/\s+/g, " ")
    .replace(/[\s.!?]+$/, "")
    .trim();
}

/** Why a name can't be a watchlist's, or null if it can. */
function refusedName(name: string): string | null {
  if (!NAME.test(name)) {
    return `Watchlist names are one word of letters, numbers, - or _, up to 20 characters, like "tech".`;
  }
  const coin = priceCommand(name);
  if (coin) {
    return `"${name}" already gets the ${coin.name} price, so it can't name a watchlist. Pick another name.`;
  }
  if (RESERVED_NAMES.has(name) || helpCommand(name) || tokenCommand(name)) {
    return `"${name}" is already a command, so it can't name a watchlist. Pick another name.`;
  }
  return null;
}

/** Something a watchlist shows: a coin's price, or a token's market data. */
// Each has the label replies name it by: a coin's symbol, a token's short
// address, or the word that named it.
type Item = { coin: Coin; label: string } | { address: string; label: string };

/** A word as the parsers read one: lowercase, no surrounding punctuation. */
function bareWord(item: string): string {
  return item.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

/**
 * What a watchlist item names, through the same parsers as a single lookup,
 * so anything you can text on its own for a price works in a list.
 */
function resolveItem(item: string): Item | null {
  const address = tokenCommand(item);
  if (address) {
    const label = address === item ? shortAddress(address) : bareWord(item).toUpperCase();
    return { address, label };
  }
  const coin = priceCommand(item);
  return coin ? { coin, label: coin.symbol } : null;
}

/**
 * How an item is stored: an address as typed (case and all), anything else
 * as its bare word ("$BTC" is "btc"). Either way it resolves the same when
 * shown, and a word that names a token is looked up again then.
 */
function storedItem(item: string, resolved: Item): string {
  return "address" in resolved && resolved.address === item ? item : bareWord(item);
}

/** "a", "a or b", "a, b or c". */
function orList(words: string[]): string {
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}

// "watchlist tech btc eth", "create watchlist crypto: btc, eth": an
// optional "create", "new" or "save", "watchlist", the name, an optional
// colon, and the items, split by spaces and/or commas. "watchlist format
// ..." is the format command instead.
const SAVE_PATTERN =
  /^(?:(?:create|new|save) )?watchlist (?!format(?:[\s:]|$))([^\s:]+)(?: ?: ?| )(.+)$/i;

/** A watchlist someone asked to save, before it's checked. */
export type WatchlistRequest = { name: string; items: string[] };

/** The watchlist a text asks to save, if it's a save command. */
export function saveWatchlistCommand(text: string | null): WatchlistRequest | null {
  const match = SAVE_PATTERN.exec(tidy(text));
  if (!match) return null;
  return {
    name: match[1].toLowerCase(),
    items: match[2].split(/[\s,]+/).filter(Boolean),
  };
}

/**
 * A checked watchlist: its items as stored, and as the confirmation names
 * them ("BTC", "0xd060…9EEC").
 */
export type CheckedWatchlist = { name: string; items: string[]; labels: string[] };

/**
 * Checks a save request: the reply saying why it can't be saved, or the
 * list to save. Every item must resolve; duplicates are dropped.
 */
export function checkWatchlist(
  request: WatchlistRequest,
): { refused: string } | { list: CheckedWatchlist } {
  const { name } = request;
  const refused = refusedName(name);
  if (refused) return { refused };

  const items: string[] = [];
  const labels: string[] = [];
  const seen = new Set<string>();
  const unknown: string[] = [];
  for (const item of request.items) {
    const resolved = resolveItem(item);
    if (!resolved) {
      if (!unknown.some((word) => word.toLowerCase() === item.toLowerCase())) {
        unknown.push(item);
      }
      continue;
    }
    // The same coin or token twice ("btc bitcoin", or an address in two
    // cases) is kept once.
    const key = "coin" in resolved ? `coin ${resolved.coin.id}` : resolved.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(storedItem(item, resolved));
    labels.push(resolved.label);
  }

  if (unknown.length > 0) {
    return {
      refused: `Didn't save "${name}": I don't know ${orList(unknown)}. Each item has to be something you could text on its own for a price, like btc, nvda or a Robinhood Chain token address.`,
    };
  }
  if (items.length === 0) {
    return { refused: `Add what to watch after the name, like "watchlist ${name} btc eth".` };
  }
  if (items.length > MAX_ITEMS) {
    return {
      refused: `Didn't save "${name}": a watchlist can hold up to ${MAX_ITEMS} items, and that's ${items.length}.`,
    };
  }
  return { list: { name, items, labels } };
}

// "watchlists", "my watchlists", "list watchlists", "show me my
// watchlists": an optional verb (and "me"), an optional "my", then
// "watchlists". The same verbs as listing alerts.
const LIST_PATTERN =
  /^(?:(?:list|show|see|view|check|get)(?: me)? )?(?:my )?watchlists$/;

/** Whether a text asks to see the sender's watchlists. */
export function listWatchlistsCommand(text: string | null): boolean {
  return LIST_PATTERN.test(tidy(text).toLowerCase());
}

/** A watchlist, as the list reply needs it. */
type ListedWatchlist = { name: string; items: string[] };

/** The reply listing someone's watchlists, or how to make one. */
export function listWatchlistsReply(lists: ListedWatchlist[]): string {
  if (lists.length === 0) {
    return `You have no watchlists. To make one, text something like "watchlist crypto btc eth".`;
  }
  const lines = lists.map(
    ({ name, items }) => `- ${name} (${items.length === 1 ? "1 item" : `${items.length} items`})`,
  );
  const count = lists.length === 1 ? "1 watchlist" : `${lists.length} watchlists`;
  return [`You have ${count}:`, ...lines, "Text a name to see its prices."].join("\n");
}

// "delete watchlist tech", "remove watchlist tech".
const DELETE_PATTERN = /^(?:delete|remove) watchlist (\S+)$/;

/** The name of the watchlist a text asks to delete, if it's a delete command. */
export function deleteWatchlistCommand(text: string | null): string | null {
  return DELETE_PATTERN.exec(tidy(text).toLowerCase())?.[1] ?? null;
}

/**
 * Saves, lists or deletes the sender's watchlists if a newly received text
 * asks to. Returns whether it was one of those commands.
 */
export async function answerWatchlistCommand(text: NewInboundText): Promise<boolean> {
  const format = formatCommand(text.body);
  if (format) {
    await answerFormatCommand(text, format.word);
    return true;
  }
  const save = saveWatchlistCommand(text.body);
  if (save) {
    await saveWatchlist(text, save);
    return true;
  }
  if (listWatchlistsCommand(text.body)) {
    await listWatchlists(text);
    return true;
  }
  const name = deleteWatchlistCommand(text.body);
  if (name) {
    await deleteWatchlist(text, name);
    return true;
  }
  return false;
}

/**
 * Saves a watchlist under the sender's handle, replacing theirs of the same
 * name, and confirms it. Nothing is saved if a check fails.
 */
async function saveWatchlist(text: NewInboundText, request: WatchlistRequest) {
  const reply = (body: string) =>
    replyInConversation({
      conversationId: text.conversationId,
      text: body,
      // One reply per inbound text, even if this runs twice.
      idempotencyKey: `watchlist-save-${text.messageId}`,
    });

  const checked = checkWatchlist(request);
  if ("refused" in checked) {
    await reply(checked.refused);
    return;
  }
  const { name, items, labels } = checked.list;

  const db = getDb();
  const { data, error } = await db
    .from("watchlists")
    .select("name")
    .eq("handle", text.from)
    .order("name");
  if (error) throw new Error(`Loading watchlists failed: ${error.message}`);
  const names = (data as { name: string }[]).map((list) => list.name);
  const replacing = names.includes(name);
  if (!replacing && names.length >= MAX_LISTS_PER_HANDLE) {
    await reply(
      `You already have ${MAX_LISTS_PER_HANDLE} watchlists, the most at once. Delete one first, like "delete watchlist ${names[0]}".`,
    );
    return;
  }

  const { error: saveError } = await db
    .from("watchlists")
    .upsert(
      { handle: text.from, name, items, updated_at: new Date().toISOString() },
      { onConflict: "handle,name" },
    );
  if (saveError) throw new Error(`Saving a watchlist failed: ${saveError.message}`);

  await reply(
    `${replacing ? "Updated" : "Saved"} your "${name}" watchlist: ${labels.join(", ")}. Text "${name}" to see prices.`,
  );
}

/** Replies with the sender's watchlists and how many items each has. */
async function listWatchlists(text: NewInboundText) {
  const { data, error } = await getDb()
    .from("watchlists")
    .select("name, items")
    .eq("handle", text.from)
    .order("name");
  if (error) throw new Error(`Loading watchlists failed: ${error.message}`);

  await replyInConversation({
    conversationId: text.conversationId,
    text: listWatchlistsReply(data as ListedWatchlist[]),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `watchlist-list-${text.messageId}`,
  });
}

/** Deletes the sender's watchlist of that name, if they have one. */
async function deleteWatchlist(text: NewInboundText, name: string) {
  let deleted = false;
  if (NAME.test(name)) {
    const { data, error } = await getDb()
      .from("watchlists")
      .delete()
      .eq("handle", text.from)
      .eq("name", name)
      .select("id");
    if (error) throw new Error(`Deleting a watchlist failed: ${error.message}`);
    deleted = data.length > 0;
  }

  await replyInConversation({
    conversationId: text.conversationId,
    text: deleted
      ? `Deleted your "${name}" watchlist.`
      : `You don't have a watchlist called "${name}". Text "watchlists" to see yours.`,
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `watchlist-delete-${text.messageId}`,
  });
}

/**
 * The watchlist name a text could be: one word that's a valid name and not
 * already a command. Whether the sender has a list by that name takes a
 * database query.
 */
export function showWatchlistCommand(text: string | null): string | null {
  const name = tidy(text).toLowerCase();
  return refusedName(name) === null ? name : null;
}

/**
 * The reply showing a watchlist: a header, then one line per item worded
 * like a single lookup. Items are resolved again, so parser changes apply
 * to saved lists. All coin prices come from one CoinMarketCap request and
 * tokens are looked up at the same time; an item that fails gets a
 * "couldn't get" line and the rest still show. With `change`, each line
 * also gets the item's change over that period, in that format.
 */
export async function watchlistReply(
  name: string,
  items: string[],
  change?: ChangeView,
): Promise<string> {
  const entries = items.map((item) => ({ item, resolved: resolveItem(item) }));
  const coins = entries.flatMap(({ resolved }) =>
    resolved && "coin" in resolved ? [resolved.coin] : [],
  );
  const quotes =
    coins.length === 0
      ? Promise.resolve(null)
      : getUsdQuotes(coins).catch((error) => {
          console.error("Fetching watchlist coin prices failed", error);
          return null;
        });

  const lines = await Promise.all(
    entries.map(async ({ item, resolved }) => {
      if (!resolved) return `Couldn't get ${item}.`;
      if ("address" in resolved) return tokenLine(resolved.address, resolved.label, change);
      const { coin } = resolved;
      const quote = (await quotes)?.get(coin.id);
      return quote === undefined
        ? `Couldn't get the ${coin.name} (${coin.symbol}) price right now.`
        : priceText(coin, quote.price) + changeSuffix(quote.price, quote.percentChanges, change);
    }),
  );
  const header = change ? `${name} (${PERIOD_HEADERS[change.period]}):` : `${name}:`;
  return [header, ...lines].join("\n");
}

/** A token's line in a watchlist, worded like a single token lookup. */
async function tokenLine(address: string, label: string, change?: ChangeView): Promise<string> {
  try {
    const token = await getDexToken("robinhood", address);
    return token
      ? tokenText(token, changeSuffix(token.priceUsd, token.percentChanges ?? {}, change))
      : `No market data for ${label} on Robinhood Chain.`;
  } catch (error) {
    console.error(`CoinMarketCap lookup of watchlist token ${address} failed`, error);
    return `Couldn't get ${label} right now.`;
  }
}

/**
 * Replies with a watchlist's prices if a newly received text is the name of
 * one of the sender's watchlists, showing the typing bubble while it looks
 * them up. Only the sender's own lists match. Returns whether it was one.
 */
export async function answerShowWatchlistCommand(text: NewInboundText): Promise<boolean> {
  const view = watchlistViewCommand(text.body);
  if (!view) return false;
  const { name, period } = view;

  const { data, error } = await getDb()
    .from("watchlists")
    .select("items")
    .eq("handle", text.from)
    .eq("name", name)
    .maybeSingle();
  if (error) throw new Error(`Loading a watchlist failed: ${error.message}`);
  if (!data) return false;
  const { items } = data as { items: string[] };

  await replyWhileTyping({
    conversationId: text.conversationId,
    compose: async () =>
      watchlistReply(
        name,
        items,
        period ? { period, format: await changeFormatOrDefault(text.from) } : undefined,
      ),
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `watchlist-show-${text.messageId}`,
  });
  return true;
}

/** The sender's change format; percent if their settings can't be read. */
async function changeFormatOrDefault(handle: string): Promise<ChangeFormat> {
  try {
    return await getChangeFormat(handle);
  } catch (error) {
    console.error("Loading the change format failed; showing percent", error);
    return "percent";
  }
}

// Asking for a watchlist with its changes: the name, then a period. "tech
// day" (also "24h", "today", "1d") for the last 24 hours, and "tech month"
// (also "30d", "1m") for the last 30 days. A name is one word, so these
// can't be a name, and the first word still has to be a name that isn't a
// command, so "btc day" or "alerts today" never match.
const PERIOD_WORDS = new Map<string, ChangePeriod>([
  ["day", "24h"],
  ["24h", "24h"],
  ["today", "24h"],
  ["1d", "24h"],
  ["month", "30d"],
  ["30d", "30d"],
  ["1m", "30d"],
]);

/** What a show reply's header calls each period: "tech (24h change):". */
const PERIOD_HEADERS: Record<ChangePeriod, string> = {
  "24h": "24h change",
  "30d": "30-day change",
};

/** A watchlist someone asked to see, and the period of changes to add, if any. */
export type WatchlistView = { name: string; period: ChangePeriod | null };

/**
 * The watchlist a text could ask to see: a possible name, optionally then a
 * period. Whether the sender has that list takes a database query.
 */
export function watchlistViewCommand(text: string | null): WatchlistView | null {
  const words = tidy(text).toLowerCase().split(" ");
  if (words.length > 2) return null;
  const period = words.length === 2 ? PERIOD_WORDS.get(words[1]) : undefined;
  if (words.length === 2 && !period) return null;
  const name = showWatchlistCommand(words[0]);
  return name ? { name, period: period ?? null } : null;
}

/** Which changes a show reply adds: the period, and the sender's format. */
type ChangeView = { period: ChangePeriod; format: ChangeFormat };

/** "+2.3%" or "-1.05%". */
const PERCENT = new Intl.NumberFormat("en-US", {
  style: "percent",
  signDisplay: "exceptZero",
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

/** A dollar change: cents from $1 up ("+$2,050.12"), four significant digits below. */
function formatDollarChange(usd: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    signDisplay: "exceptZero",
    ...(Math.abs(usd) >= 1
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { maximumSignificantDigits: 4 }),
  }).format(usd);
}

/**
 * An item's change over a period in a format: "+2.3%", "+$2,050.12" or
 * "+$2,050.12 (+2.3%)". The dollar change is what the percent means at
 * today's price: price − price / (1 + percent / 100). Null when CoinMarketCap
 * didn't report a change for the period; nothing is made up. Without a
 * price there's no dollar change, so the percent shows instead.
 */
export function changeText(
  price: number | null,
  percent: number | undefined,
  format: ChangeFormat,
): string | null {
  if (percent === undefined) return null;
  const pct = PERCENT.format(percent / 100);
  const dollars = price === null ? NaN : price - price / (1 + percent / 100);
  if (format === "percent" || !Number.isFinite(dollars)) return pct;
  const usd = formatDollarChange(dollars);
  return format === "dollars" ? usd : `${usd} (${pct})`;
}

/** ", +2.3%" to add to an item's line, or "" with no change to show. */
function changeSuffix(
  price: number | null,
  changes: PercentChanges,
  view: ChangeView | undefined,
): string {
  const text = view ? changeText(price, changes[view.period], view.format) : null;
  return text ? `, ${text}` : "";
}

// "watchlist format percent", "watchlist format dollars", "watchlist format
// both" pick how changes show; "watchlist format" alone says which is set.
const FORMAT_PATTERN = /^watchlist format:?(?: (.+))?$/;

/** What people can call each format. */
const FORMAT_WORDS = new Map<string, ChangeFormat>([
  ["percent", "percent"],
  ["percentage", "percent"],
  ["pct", "percent"],
  ["%", "percent"],
  ["dollars", "dollars"],
  ["dollar", "dollars"],
  ["usd", "dollars"],
  ["$", "dollars"],
  ["both", "both"],
]);

/** How replies describe each format, and an example of it. */
const FORMATS: Record<ChangeFormat, { name: string; example: string }> = {
  percent: { name: "as a percent", example: "+2.3%" },
  dollars: { name: "in dollars", example: "+$2,050.12" },
  both: { name: "in dollars and percent", example: "+$2,050.12 (+2.3%)" },
};

/**
 * A format command: the word after "watchlist format", or null when there
 * isn't one. Null overall when the text isn't a format command.
 */
export function formatCommand(text: string | null): { word: string | null } | null {
  const match = FORMAT_PATTERN.exec(tidy(text).toLowerCase());
  return match ? { word: match[1] ?? null } : null;
}

/** The format a format command's word names, if any. */
export function formatNamed(word: string): ChangeFormat | null {
  return FORMAT_WORDS.get(word) ?? null;
}

/**
 * Saves the sender's change format and confirms it, or says which one is
 * set when no format is given.
 */
async function answerFormatCommand(text: NewInboundText, word: string | null) {
  const reply = (body: string) =>
    replyInConversation({
      conversationId: text.conversationId,
      text: body,
      // One reply per inbound text, even if this runs twice.
      idempotencyKey: `watchlist-format-${text.messageId}`,
    });

  if (word === null) {
    const current = await getChangeFormat(text.from);
    const others = (Object.keys(FORMATS) as ChangeFormat[])
      .filter((format) => format !== current)
      .map((format) => `"watchlist format ${format}"`);
    await reply(
      `Watchlist changes show ${FORMATS[current].name}, like ${FORMATS[current].example}. To switch, text ${others.join(" or ")}.`,
    );
    return;
  }
  const format = formatNamed(word);
  if (!format) {
    await reply(`Pick percent, dollars or both, like "watchlist format both".`);
    return;
  }
  await setChangeFormat(text.from, format);
  await reply(
    `Watchlist changes will show ${FORMATS[format].name}, like ${FORMATS[format].example}. Text a watchlist's name with "day" or "month" to see them.`,
  );
}
