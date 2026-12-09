import "server-only";

import { getDexToken, getUsdPrices, type Coin } from "./coinmarketcap";
import { helpCommand } from "./help-command";
import { loginCodeCommand } from "./login-challenges";
import type { NewInboundText } from "./inbound-texts";
import { replyInConversation, replyWhileTyping } from "./msgbubbles";
import { optOutKeyword } from "./opt-outs";
import { priceCommand, priceText } from "./price-commands";
import { getDb } from "./supabase";
import { shortAddress, tokenCommand, tokenText } from "./token-commands";
import { DEFAULT_SETTINGS, getUserSettings } from "./user-settings";

/**
 * Items one watchlist can hold. Showing a list costs at most a CoinMarketCap
 * credit per token in it, plus one for all its coins, and nothing for any
 * looked up in the last minute.
 */
const MAX_ITEMS = 10;
/** Watchlists one person can have at once. */
const MAX_LISTS_PER_HANDLE = 10;

/** A watchlist name: one word of letters, digits, - or _, stored lowercase. */
const NAME = /^[a-z0-9_-]{1,20}$/;

// Words that are commands, or are kept for them, so a watchlist with one of
// these names could never be shown: alerts, watchlists, STOP and START, and
// cancelling. Anything helpCommand, priceCommand, tokenCommand,
// loginCodeCommand or optOutKeyword ("end", "yes", ...) accepts is refused
// too, through those parsers, so new coins, help words, login codes and
// opt-out words stay off-limits without a change here.
const RESERVED_NAMES = new Set([
  "alert",
  "alerts",
  "watchlist",
  "watchlists",
  "delete",
  "remove",
  "rename",
  "stop",
  "start",
  "cancel",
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
  if (
    RESERVED_NAMES.has(name) ||
    helpCommand(name) ||
    tokenCommand(name) ||
    loginCodeCommand(name) ||
    optOutKeyword(name)
  ) {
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

/**
 * What an item is, whatever it was typed as: "coin:1", or "token:" and the
 * lowercase address. "btc" and "bitcoin" share one, as do "nvda" and its
 * address.
 */
function itemKey(resolved: Item): string {
  return "coin" in resolved
    ? `coin:${resolved.coin.id}`
    : `token:${resolved.address.toLowerCase()}`;
}

/** "a", "a or b", "a, b or c". */
function orList(words: string[]): string {
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}

// "watchlist tech btc eth", "create watchlist crypto: btc, eth": an
// optional "create", "new" or "save", "watchlist", the name, an optional
// colon, and the items, split by spaces and/or commas.
const SAVE_PATTERN = /^(?:(?:create|new|save) )?watchlist ([^\s:]+)(?: ?: ?| )(.+)$/i;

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
    const key = itemKey(resolved);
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

// "rename watchlist tech to stocks", "rename watchlist tech stocks",
// "rename tech to stocks": "rename", then "watchlist", "to" or both
// between the names. No other command starts with "rename", and "to" on
// its own is never taken as the new name ("rename watchlist tech to").
const RENAME_PATTERNS = [
  /^rename watchlist (\S+) (?:to )?(?!to$)(\S+)$/,
  /^rename (\S+) to (\S+)$/,
];

/** A rename someone asked for: the list's current name and its new one. */
export type RenameRequest = { from: string; to: string };

/** The rename a text asks for, if it's a rename command. */
export function renameWatchlistCommand(text: string | null): RenameRequest | null {
  const tidied = tidy(text).toLowerCase();
  for (const pattern of RENAME_PATTERNS) {
    const match = pattern.exec(tidied);
    if (match) return { from: match[1], to: match[2] };
  }
  return null;
}

/**
 * Saves, lists, deletes or renames the sender's watchlists if a newly
 * received text asks to. Returns whether it was one of those commands.
 */
export async function answerWatchlistCommand(text: NewInboundText): Promise<boolean> {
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
  const rename = renameWatchlistCommand(text.body);
  if (rename) {
    await renameWatchlist(text, rename);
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
      to: text.from,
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
    .select("name, last_checked_at, last_prices")
    .eq("handle", text.from)
    .order("name");
  if (error) throw new Error(`Loading watchlists failed: ${error.message}`);
  const lists = data as {
    name: string;
    last_checked_at: string | null;
    last_prices: Record<string, number>;
  }[];
  const names = lists.map((list) => list.name);
  const replaced = lists.find((list) => list.name === name);
  const replacing = replaced !== undefined;
  if (!replacing && names.length >= MAX_LISTS_PER_HANDLE) {
    await reply(
      `You already have ${MAX_LISTS_PER_HANDLE} watchlists, the most at once. Delete one first, like "delete watchlist ${names[0]}".`,
    );
    return;
  }

  // Replacing a list keeps its last check: the time, and the prices of the
  // items still in it. The rest are dropped.
  const keys = new Set(items.map((item) => itemKey(resolveItem(item)!)));
  const lastPrices = Object.fromEntries(
    Object.entries(replaced?.last_prices ?? {}).filter(([key]) => keys.has(key)),
  );
  const { error: saveError } = await db
    .from("watchlists")
    .upsert(
      {
        handle: text.from,
        name,
        items,
        last_checked_at: replaced?.last_checked_at ?? null,
        last_prices: lastPrices,
        updated_at: new Date().toISOString(),
      },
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
    to: text.from,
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
    to: text.from,
    text: deleted
      ? `Deleted your "${name}" watchlist.`
      : `You don't have a watchlist called "${name}". Text "watchlists" to see yours.`,
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `watchlist-delete-${text.messageId}`,
  });
}

/** Postgres' error code for a unique constraint violation. */
const UNIQUE_VIOLATION = "23505";

/**
 * Renames one of the sender's watchlists, in a single update. The new name
 * follows the same rules as saving one. The (handle, name) unique
 * constraint refuses a name they already use, even if two texts race.
 */
async function renameWatchlist(text: NewInboundText, { from, to }: RenameRequest) {
  const reply = (body: string) =>
    replyInConversation({
      conversationId: text.conversationId,
      to: text.from,
      text: body,
      // One reply per inbound text, even if this runs twice.
      idempotencyKey: `watchlist-rename-${text.messageId}`,
    });
  const missing = `You don't have a watchlist called "${from}". Text "watchlists" to see yours.`;

  const refused = refusedName(to);
  if (refused) {
    await reply(refused);
    return;
  }
  if (!NAME.test(from)) {
    await reply(missing);
    return;
  }
  if (from === to) {
    await reply(`That's the same name, so there's nothing to rename.`);
    return;
  }

  const { data, error } = await getDb()
    .from("watchlists")
    .update({ name: to, updated_at: new Date().toISOString() })
    .eq("handle", text.from)
    .eq("name", from)
    .select("id");
  if (error?.code === UNIQUE_VIOLATION) {
    await reply(
      `You already have a watchlist called "${to}". Pick another name, or delete that one first.`,
    );
    return;
  }
  if (error) throw new Error(`Renaming a watchlist failed: ${error.message}`);

  await reply(
    data.length > 0 ? `Renamed "${from}" to "${to}". Text "${to}" to see prices.` : missing,
  );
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

/** The last time a list was shown, and the prices it showed, by item key. */
export type Baseline = { checkedAt: Date | null; prices: Record<string, number> };

/**
 * What showing a watchlist found: the reply, and the baseline for next
 * time. `saved` is how many items got a price; with none, there's nothing
 * worth saving.
 */
export type ShownWatchlist = { text: string; baseline: Baseline; saved: number };

/** One item's part of a show reply. */
type ShownItem = {
  /** What the item is (itemKey), or null if it no longer resolves. */
  key: string | null;
  /** Its price now, or null if it didn't come back. */
  price: number | null;
  /** Its line, given the change to show after the price (", +2.3%" or ""). */
  line: (change: string) => string;
};

/** "+2.3%" or "-1.05%". */
const PERCENT = new Intl.NumberFormat("en-US", {
  style: "percent",
  signDisplay: "exceptZero",
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

/** How long ago a check was: "5 minutes ago", "3 hours ago", "2 days ago". */
export function timeAgo(then: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  const [count, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 24 * 60
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / (24 * 60)), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/**
 * The reply showing a watchlist: a header, then one line per item worded
 * like a single lookup. Items are resolved again, so parser changes apply
 * to saved lists. All coin prices come from one CoinMarketCap request and
 * tokens are looked up at the same time; an item that fails gets a
 * "couldn't get" line and the rest still show.
 *
 * With `showMoves` (a setting people turn on at /settings; off by default)
 * each item with a price from the last check also gets its change since
 * then, and the first time (or when no item has an earlier price) the reply
 * says the change will show next time instead. Without it, the reply is
 * just the prices. Either way, the new baseline keeps each price that came
 * back, and the earlier price of any item that didn't.
 */
export async function watchlistReply(
  name: string,
  items: string[],
  {
    last = { checkedAt: null, prices: {} },
    showMoves = false,
  }: { last?: Baseline; showMoves?: boolean } = {},
  now = new Date(),
): Promise<ShownWatchlist> {
  const entries = items.map((item) => ({ item, resolved: resolveItem(item) }));
  const coins = entries.flatMap(({ resolved }) =>
    resolved && "coin" in resolved ? [resolved.coin] : [],
  );
  const prices =
    coins.length === 0
      ? Promise.resolve(null)
      : getUsdPrices(coins).catch((error) => {
          console.error("Fetching watchlist coin prices failed", error);
          return null;
        });

  const shown = await Promise.all(
    entries.map(async ({ item, resolved }): Promise<ShownItem> => {
      if (!resolved) {
        return { key: null, price: null, line: () => `Couldn't get ${item}.` };
      }
      const key = itemKey(resolved);
      if ("address" in resolved) {
        return { key, ...(await tokenLine(resolved.address, resolved.label)) };
      }
      const { coin } = resolved;
      const price = (await prices)?.get(coin.id);
      if (price === undefined) {
        const failed = `Couldn't get the ${coin.name} (${coin.symbol}) price right now.`;
        return { key, price: null, line: () => failed };
      }
      return { key, price, line: (change) => priceText(coin, price) + change };
    }),
  );

  const compared =
    showMoves && last.checkedAt !== null && shown.some(({ key }) => key && key in last.prices);
  const lines = shown.map(({ key, price, line }) => {
    const before = key ? last.prices[key] : undefined;
    return line(
      compared && price !== null && before !== undefined
        ? `, ${PERCENT.format((price - before) / before)}`
        : "",
    );
  });

  const baseline: Baseline = { checkedAt: now, prices: {} };
  let saved = 0;
  for (const { key, price } of shown) {
    if (!key) continue;
    if (price !== null) {
      baseline.prices[key] = price;
      saved++;
    } else if (key in last.prices) {
      baseline.prices[key] = last.prices[key];
    }
  }

  const text = compared
    ? [`${name}, since you last checked ${timeAgo(last.checkedAt!, now)}:`, ...lines]
    : [
        `${name}:`,
        ...lines,
        ...(showMoves && saved > 0
          ? [`Text "${name}" again later to see how much each moved since now.`]
          : []),
      ];
  return { text: text.join("\n"), baseline, saved };
}

/** A token's part of a show reply, worded like a single token lookup. */
async function tokenLine(
  address: string,
  label: string,
): Promise<Omit<ShownItem, "key">> {
  try {
    const token = await getDexToken("robinhood", address);
    return token
      ? { price: token.priceUsd, line: (change) => tokenText(token, change) }
      : { price: null, line: () => `No market data for ${label} on Robinhood Chain.` };
  } catch (error) {
    console.error(`CoinMarketCap lookup of watchlist token ${address} failed`, error);
    return { price: null, line: () => `Couldn't get ${label} right now.` };
  }
}

/**
 * Replies with a watchlist's prices if a newly received text is the name of
 * one of the sender's watchlists, and how much each moved since they last
 * checked it if they turned that on at /settings. Shows the typing bubble
 * while it looks them up, then saves what it showed as the baseline for
 * next time. Only the sender's own lists match. Returns whether it was one.
 */
export async function answerShowWatchlistCommand(text: NewInboundText): Promise<boolean> {
  const name = showWatchlistCommand(text.body);
  if (!name) return false;

  const db = getDb();
  const { data, error } = await db
    .from("watchlists")
    .select("id, items, last_checked_at, last_prices")
    .eq("handle", text.from)
    .eq("name", name)
    .maybeSingle();
  if (error) throw new Error(`Loading a watchlist failed: ${error.message}`);
  if (!data) return false;
  const list = data as {
    id: number;
    items: string[];
    last_checked_at: string | null;
    last_prices: Record<string, number>;
  };

  // Whether to show moves: one small lookup, only once a list matched, and
  // started now so it runs alongside the opt-out check before the reply. If
  // it fails, the reply shows the prices alone, as by default.
  const settings = getUserSettings(text.from).catch((settingsError) => {
    console.error("Loading settings for a watchlist reply failed", settingsError);
    return DEFAULT_SETTINGS;
  });

  let shown: ShownWatchlist | undefined;
  await replyWhileTyping({
    conversationId: text.conversationId,
    to: text.from,
    compose: async () => {
      shown = await watchlistReply(name, list.items, {
        last: {
          checkedAt: list.last_checked_at ? new Date(list.last_checked_at) : null,
          prices: list.last_prices,
        },
        showMoves: (await settings).showWatchlistMoves,
      });
      return shown.text;
    },
    // One reply per inbound text, even if this runs twice.
    idempotencyKey: `watchlist-show-${text.messageId}`,
  });

  // Once the reply is out, what it showed is the baseline for next time,
  // even with moves off, so "since you last checked" stays true and turning
  // them on shows moves on the very next check. Nothing is saved if no price
  // came back, so the last good check stays.
  if (shown && shown.saved > 0) {
    const { error: saveError } = await db
      .from("watchlists")
      .update({
        last_checked_at: shown.baseline.checkedAt!.toISOString(),
        last_prices: shown.baseline.prices,
      })
      .eq("id", list.id)
      .eq("handle", text.from);
    if (saveError) throw new Error(`Saving a watchlist check failed: ${saveError.message}`);
  }
  return true;
}
