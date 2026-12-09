import "server-only";

import { anthropicReader } from "./screenshot-reader-anthropic";
import { openaiReader } from "./screenshot-reader-openai";
import type { ScreenshotReader } from "./screenshot-reading";

/**
 * The reader for the configured AI provider: Anthropic's if
 * ANTHROPIC_API_KEY is set, OpenAI's if only OPENAI_API_KEY is, or null if
 * neither is, which turns reading screenshots off.
 */
export function screenshotReader(): ScreenshotReader | null {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (anthropicKey) return anthropicReader(anthropicKey);
  const openaiKey = process.env.OPENAI_API_KEY;
  if (openaiKey) return openaiReader(openaiKey);
  return null;
}
