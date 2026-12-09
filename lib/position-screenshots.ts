import "server-only";

import { coinNamed, getUsdPrice, type Coin } from "./coinmarketcap";
import { coinList } from "./help-command";
import type { NewInboundText } from "./inbound-texts";
import {
  AttachmentDownloadError,
  downloadAttachment,
  findImageAttachment,
  replyInConversation,
  replyWhileTyping,
  type Attachment,
} from "./msgbubbles";
import { alertCommand } from "./price-alerts";
import { USD } from "./price-commands";
import { claimScreenshotRead, SCREENSHOT_READS_PER_DAY } from "./screenshot-limit";
import { screenshotReader } from "./screenshot-reader";
import type { ImageType, ScreenshotImage, ScreenshotReader } from "./screenshot-reading";
import { isStockTicker } from "./token-commands";

// Someone shares a screenshot of a trading position (a perp on an exchange
// app, say), an AI model reads its coin, side and liquidation price, and
// the reply suggests a price alert a little before liquidation, as the
// "alert <coin> <price>" command to text. Nothing is saved: not the image,
// not what the model read. The person sets the alert by texting it.

// How far from the liquidation price the suggested alert goes off: above it
// for a long, below it for a short, so there's time to act.
export const LIQUIDATION_BUFFER = 0.05;

// The largest screenshot read. Phone screenshots are well under this.
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

// What the model reads is checked against the coin's price now. A
// liquidation price more than this many times away from it either way is a
// misread (or a made-up number), as is a mark price more than this many
// times away.
const LIQUIDATION_RANGE = 10;
const MARK_PRICE_RANGE = 2;

// Suggested alert prices are rounded to this many significant digits, away
// from the liquidation price: "61,200", not "61,110.45".
const ALERT_DIGITS = 3;

type Side = "long" | "short";

/** What reading a screenshot came to, for a text or a page to say. */
export type ScreenshotResult =
  /** A position and the alert to text for it. */
  | {
      kind: "alert";
      coin: Coin;
      side: Side;
      liquidationUsd: number;
      priceUsd: number;
      alertUsd: number;
      /** The command to text, which alertCommand reads as this alert. */
      command: string;
    }
  /** A position whose coin is already within the buffer of liquidation. */
  | { kind: "near"; coin: Coin; side: Side; liquidationUsd: number; priceUsd: number }
  /**
   * A position in something alerts don't cover. `ticker` is a stock token
   * the app knows, or null for anything else (never the model's words).
   */
  | { kind: "unsupported"; ticker: string | null }
  /** No position the checks accept. */
  | { kind: "unreadable" }
  /** Not a PNG, JPEG, GIF or WebP image, or too big. */
  | { kind: "bad-image" }
  /** The coin's price couldn't be looked up to check the position against. */
  | { kind: "no-price"; coin: Coin }
  /** No AI provider configured, or it (or the download) failed. */
  | { kind: "unavailable" }
  /** The person has hit the daily limit (said once; after that, nothing). */
  | { kind: "limit" };

/** The image type of these bytes, by their first few, or null if unreadable. */
function sniffImageType(data: Buffer): ImageType | null {
  const ascii = (start: number, end: number) => data.subarray(start, end).toString("latin1");
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * A screenshot ready to read, or null if these bytes are too many or
 * aren't a PNG, JPEG, GIF or WebP image. The type comes from the bytes,
 * never from what the sender said they were.
 */
export function screenshotImage(data: Buffer): ScreenshotImage | null {
  if (data.length === 0 || data.length > MAX_SCREENSHOT_BYTES) return null;
  const type = sniffImageType(data);
  return type ? { type, data } : null;
}

// The attachment types worth downloading. The bytes are checked again.
const READABLE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"]);

// A ticker as a position shows it: 2 to 10 letters and digits, maybe after
// a "$" and before a quote currency or contract suffix ("BTC-PERP",
// "ETHUSDT", "$SOL"). The whole field must match, so a sentence never does.
const TICKER =
  /^\$?([a-z0-9]{2,10}?)(?:[-/_ ]?(?:usdt|usdc|usd|perp|swap)){0,3}$/i;

/** A positive, finite number, or null. */
function positive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** An optional price: a positive number, null for 0 (not shown), or undefined if invalid. */
function optionalPrice(value: unknown): number | null | undefined {
  if (value === 0) return null;
  return positive(value) ?? undefined;
}

/** What the model read, once its fields check out on their own. */
type Reading =
  | {
      kind: "position";
      coin: Coin;
      side: Side;
      liquidationUsd: number;
      entryUsd: number | null;
      markUsd: number | null;
    }
  | { kind: "unsupported"; ticker: string | null }
  | { kind: "unreadable" };

/**
 * Checks the model's answer field by field. It's untrusted: the screenshot
 * may have talked the model into anything, so only exact, expected values
 * pass. The coin must be one the app knows, the side long or short, and
 * every price a positive number.
 */
export function checkReading(answer: unknown): Reading {
  const unreadable = { kind: "unreadable" } as const;
  if (!answer || typeof answer !== "object") return unreadable;
  const fields = answer as Record<string, unknown>;
  if (fields.found !== true || fields.confident !== true) return unreadable;

  const match = typeof fields.coin === "string" ? TICKER.exec(fields.coin.trim()) : null;
  if (!match) return unreadable;
  const ticker = match[1].toLowerCase();
  const coin = coinNamed(ticker);
  if (!coin) {
    // A stock token the app knows can be named back; anything else came
    // from the model, so it isn't repeated.
    return { kind: "unsupported", ticker: isStockTicker(ticker) ? ticker.toUpperCase() : null };
  }

  const side = fields.side === "long" || fields.side === "short" ? fields.side : null;
  const liquidationUsd = positive(fields.liquidation_price);
  const entryUsd = optionalPrice(fields.entry_price);
  const markUsd = optionalPrice(fields.mark_price);
  if (!side || !liquidationUsd || entryUsd === undefined || markUsd === undefined) {
    return unreadable;
  }
  return { kind: "position", coin, side, liquidationUsd, entryUsd, markUsd };
}

/**
 * Whether a position's prices fit together with the coin's price now: the
 * liquidation price on the losing side of it (below for a long, above for a
 * short) and of the entry price, within LIQUIDATION_RANGE times of it, and
 * any mark price within MARK_PRICE_RANGE times of it.
 */
function plausible(reading: Extract<Reading, { kind: "position" }>, priceUsd: number): boolean {
  const { side, liquidationUsd, entryUsd, markUsd } = reading;
  const below = (a: number, b: number) => (side === "long" ? a < b : a > b);
  if (!below(liquidationUsd, priceUsd)) return false;
  if (entryUsd !== null && !below(liquidationUsd, entryUsd)) return false;
  if (liquidationUsd < priceUsd / LIQUIDATION_RANGE) return false;
  if (liquidationUsd > priceUsd * LIQUIDATION_RANGE) return false;
  if (markUsd !== null && (markUsd < priceUsd / MARK_PRICE_RANGE || markUsd > priceUsd * MARK_PRICE_RANGE)) {
    return false;
  }
  return true;
}

/**
 * The alert price for a liquidation price, as the command writes it: the
 * buffer away from liquidation (above for a long, below for a short), then
 * rounded to ALERT_DIGITS significant digits further that way, so the
 * buffer is never less than LIQUIDATION_BUFFER. "61,200", or "1.11".
 */
function alertPrice(side: Side, liquidationUsd: number): string {
  const target = liquidationUsd * (side === "long" ? 1 + LIQUIDATION_BUFFER : 1 - LIQUIDATION_BUFFER);
  const exponent = Math.floor(Math.log10(target)) - (ALERT_DIGITS - 1);
  const step = 10 ** exponent;
  // The nudge keeps float error (611.0000001 steps) from adding a step.
  const steps = side === "long" ? Math.ceil(target / step - 1e-9) : Math.floor(target / step + 1e-9);
  const decimals = Math.max(0, -exponent);
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(steps * step);
}

/**
 * Checks a reading against the coin's price now and works out the alert to
 * suggest. The suggested command is parsed back with alertCommand, the same
 * parser texts go through, so it's sure to set this alert.
 */
async function suggestAlert(reading: Reading): Promise<ScreenshotResult> {
  if (reading.kind !== "position") return reading;
  const { coin, side, liquidationUsd } = reading;

  let priceUsd: number;
  try {
    priceUsd = await getUsdPrice(coin);
  } catch (error) {
    console.error(`Fetching the ${coin.symbol} price for a screenshot failed`, error);
    return { kind: "no-price", coin };
  }
  if (!plausible(reading, priceUsd)) return { kind: "unreadable" };

  const command = `alert ${coin.symbol.toLowerCase()} ${alertPrice(side, liquidationUsd)}`;
  const parsed = alertCommand(command);
  if (parsed?.kind !== "price" || parsed.coin.id !== coin.id) {
    throw new Error(`The suggested alert "${command}" doesn't parse`);
  }
  const alertUsd = parsed.targetUsd;
  // Already past the alert price: an alert there would fire the wrong way.
  if (side === "long" ? alertUsd >= priceUsd : alertUsd <= priceUsd) {
    return { kind: "near", coin, side, liquidationUsd, priceUsd };
  }
  return { kind: "alert", coin, side, liquidationUsd, priceUsd, alertUsd, command };
}

/**
 * Reads a screenshot with the AI model and checks what it read. The caller
 * has already counted it against the person's limit.
 */
export async function readScreenshot(
  image: ScreenshotImage,
  reader: ScreenshotReader,
): Promise<ScreenshotResult> {
  let answer: unknown;
  try {
    answer = await reader.read(image);
  } catch (error) {
    // No image, model output or person in the log.
    console.error(
      `Reading a screenshot with ${reader.provider} failed: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
    );
    return { kind: "unavailable" };
  }
  return suggestAlert(checkReading(answer));
}

/** "a BTC long", "an ETH short": the article as the symbol is spelled out. */
function aPosition(coin: Coin, side: Side): string {
  return `${/^[aefhilmnorsx]/i.test(coin.symbol) ? "an" : "a"} ${coin.symbol} ${side}`;
}

/** A liquidation price: whole dollars from $1,000, cents from $1, else 4 digits. */
function formatLiquidation(usd: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    ...(usd >= 1000
      ? { maximumFractionDigits: 0 }
      : usd >= 1
        ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        : { maximumSignificantDigits: 4 }),
  }).format(usd);
}

/** The percent the buffer is, as the replies say it: "5%". */
const BUFFER_PERCENT = `${Math.round(LIQUIDATION_BUFFER * 100)}%`;

/**
 * What a result says, as a text or on a page. Every word is from these
 * templates; only checked fields fill them in.
 */
export function screenshotReply(result: ScreenshotResult): string {
  switch (result.kind) {
    case "alert":
      return `Looks like ${aPosition(result.coin, result.side)} with liquidation near ${formatLiquidation(result.liquidationUsd)}. Text "${result.command}" to get a text before it gets there. Not financial advice.`;
    case "near":
      return `Looks like ${aPosition(result.coin, result.side)} with liquidation near ${formatLiquidation(result.liquidationUsd)}, and ${result.coin.symbol} is already within ${BUFFER_PERCENT} of it at ${USD.format(result.priceUsd)}. Not financial advice.`;
    case "unsupported":
      return result.ticker
        ? `Looks like a position in ${result.ticker}, but TraderTexts can only set alerts for ${coinList()} so far.`
        : `TraderTexts can only set alerts for ${coinList()} so far, and that position doesn't look like one of them.`;
    case "unreadable":
      return "Couldn't find a liquidation price in that screenshot. Try a closer crop of the position.";
    case "bad-image":
      return `Couldn't open that image. Send a PNG or JPEG screenshot under ${MAX_SCREENSHOT_BYTES / 1024 / 1024} MB.`;
    case "no-price":
      return `Couldn't get the ${result.coin.name} price to check that screenshot. Try again in a minute.`;
    case "unavailable":
      return `TraderTexts can't read screenshots right now. To set an alert yourself, text something like "alert btc 50000".`;
    case "limit":
      return `TraderTexts reads up to ${SCREENSHOT_READS_PER_DAY} screenshots a day, and you've hit that. Try again tomorrow.`;
  }
}

/** Downloads a texted image and reads it. */
async function readTextedImage(
  attachment: Attachment,
  reader: ScreenshotReader,
  messageId: string,
): Promise<ScreenshotResult> {
  let data: Buffer;
  try {
    data = await downloadAttachment(attachment, { maxBytes: MAX_SCREENSHOT_BYTES });
  } catch (error) {
    if (
      error instanceof AttachmentDownloadError &&
      (error.reason === "too-large" || error.reason === "not-an-image")
    ) {
      return { kind: "bad-image" };
    }
    console.error(`Downloading the image on message ${messageId} failed: ${String(error)}`);
    return { kind: "unavailable" };
  }
  const image = screenshotImage(data);
  if (!image) return { kind: "bad-image" };
  return readScreenshot(image, reader);
}

/**
 * Replies to a text with an image attached (with or without words) with
 * the alert to set for the position it shows, showing the typing bubble
 * while it downloads and reads the image. Returns whether it answered: a
 * text whose attachments aren't images (a voice memo, say) is left for the
 * other commands. Each person gets SCREENSHOT_READS_PER_DAY reads a day;
 * the first one over gets a text saying so, and the rest nothing.
 */
export async function answerScreenshotCommand(text: NewInboundText): Promise<boolean> {
  if (!text.hasAttachments) return false;
  // One reply per inbound text, even if this runs twice.
  const idempotencyKey = `screenshot-${text.messageId}`;
  const reply = (result: ScreenshotResult) =>
    replyInConversation({
      conversationId: text.conversationId,
      to: text.from,
      text: screenshotReply(result),
      idempotencyKey,
    });

  let found: Attachment | null;
  try {
    found = await findImageAttachment(text.messageId);
  } catch (error) {
    console.error(`Looking up the attachments on message ${text.messageId} failed`, error);
    await reply({ kind: "unavailable" });
    return true;
  }
  if (!found) return false;
  const attachment = found;

  const reader = screenshotReader();
  if (!reader) {
    await reply({ kind: "unavailable" });
    return true;
  }
  // Refused before it counts against the limit.
  if (
    !READABLE_TYPES.has(attachment.mimeType ?? "") ||
    (attachment.sizeBytes ?? 0) > MAX_SCREENSHOT_BYTES
  ) {
    await reply({ kind: "bad-image" });
    return true;
  }

  const claim = await claimScreenshotRead(text.from);
  if (claim === "quiet") return true;
  if (claim === "refused") {
    await reply({ kind: "limit" });
    return true;
  }

  await replyWhileTyping({
    conversationId: text.conversationId,
    to: text.from,
    compose: async () =>
      screenshotReply(await readTextedImage(attachment, reader, text.messageId)),
    idempotencyKey,
  });
  return true;
}
