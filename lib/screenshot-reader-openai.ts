import "server-only";

import OpenAI from "openai";
import {
  READER_INSTRUCTIONS,
  READER_MAX_RETRIES,
  READER_MAX_TOKENS,
  READER_PROMPT,
  READER_SCHEMA,
  READER_TIMEOUT_MS,
  type ScreenshotReader,
} from "./screenshot-reading";

// GPT-6 Luna: OpenAI's cheapest current model, with image input and
// structured outputs. OPENAI_MODEL overrides it.
const DEFAULT_MODEL = "gpt-6-luna";

/** Reads screenshots with an OpenAI model, through the Responses API. */
export function openaiReader(apiKey: string): ScreenshotReader {
  const client = new OpenAI({
    apiKey,
    timeout: READER_TIMEOUT_MS,
    maxRetries: READER_MAX_RETRIES,
  });
  const model = process.env.OPENAI_MODEL || DEFAULT_MODEL;

  return {
    provider: "openai",
    async read(image) {
      const response = await client.responses.create({
        model,
        instructions: READER_INSTRUCTIONS,
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_image",
                image_url: `data:${image.type};base64,${image.data.toString("base64")}`,
                detail: "high",
              },
              { type: "input_text", text: READER_PROMPT },
            ],
          },
        ],
        text: {
          format: { type: "json_schema", name: "position", schema: READER_SCHEMA, strict: true },
        },
        reasoning: { effort: "low" },
        max_output_tokens: READER_MAX_TOKENS,
        // Responses are kept on OpenAI's side unless this is off. Nothing
        // here needs them later.
        store: false,
      });
      // Cut off at max_output_tokens, or declined (a refusal has no
      // output_text): no usable answer.
      if (response.status !== "completed" || !response.output_text) return null;
      try {
        return JSON.parse(response.output_text) as unknown;
      } catch {
        return null;
      }
    },
  };
}
