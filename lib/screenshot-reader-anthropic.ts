import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import {
  READER_INSTRUCTIONS,
  READER_MAX_RETRIES,
  READER_MAX_TOKENS,
  READER_PROMPT,
  READER_SCHEMA,
  READER_TIMEOUT_MS,
  type ScreenshotReader,
} from "./screenshot-reading";

// Claude Haiku 5.5: the cheapest current Claude model, with vision and
// structured outputs, and reading a few labeled numbers off a screenshot
// doesn't need more. ANTHROPIC_MODEL overrides it.
const DEFAULT_MODEL = "claude-haiku-5-5";

/** Reads screenshots with Claude, through the Messages API. */
export function anthropicReader(apiKey: string): ScreenshotReader {
  const client = new Anthropic({
    apiKey,
    timeout: READER_TIMEOUT_MS,
    maxRetries: READER_MAX_RETRIES,
  });
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;

  return {
    provider: "anthropic",
    async read(image) {
      let response;
      try {
        response = await client.messages.parse({
          model,
          max_tokens: READER_MAX_TOKENS,
          system: READER_INSTRUCTIONS,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: image.type,
                    data: image.data.toString("base64"),
                  },
                },
                { type: "text", text: READER_PROMPT },
              ],
            },
          ],
          // Low effort: a short think at most. Structured output keeps the
          // answer to the schema's fields.
          output_config: { effort: "low", format: jsonSchemaOutputFormat(READER_SCHEMA) },
        });
      } catch (error) {
        // An answer that isn't JSON (cut off at max_tokens, say) is no
        // answer. Failed requests are the provider failing.
        if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) {
          return null;
        }
        throw error;
      }
      // A refusal, or running out of tokens, leaves no usable answer.
      if (response.stop_reason !== "end_turn") return null;
      return response.parsed_output as unknown;
    },
  };
}
