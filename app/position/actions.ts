"use server";

import { redirect } from "next/navigation";
import {
  MAX_SCREENSHOT_BYTES,
  readScreenshot,
  screenshotImage,
  screenshotReply,
  type ScreenshotResult,
} from "@/lib/position-screenshots";
import { claimScreenshotRead } from "@/lib/screenshot-limit";
import { screenshotReader } from "@/lib/screenshot-reader";
import { getSessionHandle } from "@/lib/session";

/**
 * What reading an uploaded screenshot came to, for the form to show: the
 * same words a texted screenshot gets, and the alert command on its own
 * when there's one to text.
 */
export type PositionState = { ok: boolean; message: string; command: string | null };

function answer(result: ScreenshotResult): PositionState {
  return {
    ok: result.kind === "alert" || result.kind === "near",
    message: screenshotReply(result),
    command: result.kind === "alert" ? result.command : null,
  };
}

/**
 * Reads the logged-in person's uploaded position screenshot (the form's
 * `screenshot` file) and suggests an alert near its liquidation price,
 * checked the same way as a texted one. It reads the session itself, since
 * it can be POSTed to directly; logged out, it goes to /login.
 *
 * It shows the alert command rather than setting the alert: the person
 * checks the price first and texts it, so a misread screenshot never
 * becomes an alert on its own. Uploads count toward the same daily limit
 * as texted screenshots, and nothing about the image is kept.
 */
export async function readPosition(
  _previous: PositionState,
  formData: FormData,
): Promise<PositionState> {
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/position");

  const file = formData.get("screenshot");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, message: "Choose a screenshot to upload.", command: null };
  }
  // Checked before reading it, and again by its bytes.
  if (file.size > MAX_SCREENSHOT_BYTES) return answer({ kind: "bad-image" });
  const image = screenshotImage(Buffer.from(await file.arrayBuffer()));
  if (!image) return answer({ kind: "bad-image" });

  const reader = screenshotReader();
  if (!reader) return answer({ kind: "unavailable" });

  try {
    // Over the limit, the page says so every time: it's answering an upload.
    if ((await claimScreenshotRead(handle)) !== "read") return answer({ kind: "limit" });
  } catch (error) {
    console.error("Claiming a screenshot read failed", error);
    return answer({ kind: "unavailable" });
  }
  return answer(await readScreenshot(image, reader));
}
