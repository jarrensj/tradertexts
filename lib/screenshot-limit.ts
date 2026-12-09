import "server-only";

import { optOutHandle } from "./opt-outs";
import { getDb } from "./supabase";

// Each screenshot read sends an image to an AI model, which costs about a
// tenth of a cent, so one person can have at most this many read in a
// rolling day. It's tighter than any limit on texts, since a scripted
// sender could otherwise run up the AI bill. The limit reply (in
// screenshotReply) says "a day", so change it with the window.
export const SCREENSHOT_READS_PER_DAY = 10;
const WINDOW_SECONDS = 24 * 60 * 60;

/**
 * What to do with a screenshot: "read" it (counted), tell the person
 * they've hit the limit ("refused", once), or do nothing ("quiet", after
 * they've been told).
 */
export type ScreenshotClaim = "read" | "refused" | "quiet";

/**
 * Claims one screenshot read for `handle` (in the form opt-outs keep, so
 * a texted-in handle and a logged-in one share a limit), or says it's
 * over the limit. Throws if the database can't be asked.
 */
export async function claimScreenshotRead(handle: string): Promise<ScreenshotClaim> {
  const { data, error } = await getDb().rpc("claim_screenshot_read", {
    p_handle: optOutHandle(handle),
    p_limit: SCREENSHOT_READS_PER_DAY,
    p_window_seconds: WINDOW_SECONDS,
  });
  if (error) throw new Error(`Claiming a screenshot read failed: ${error.message}`);
  if (data !== "read" && data !== "refused" && data !== "quiet") {
    throw new Error(`Claiming a screenshot read returned ${JSON.stringify(data)}`);
  }
  return data;
}
