import { Effect, Schedule } from "effect";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { Problem } from "./model";

function failure(error: unknown) {
  if (error instanceof OpenAI.APIError) {
    if (error.status === 429) return "quota" as const;
    if (error.status && error.status >= 500) return "temporary" as const;
  }
  return "failed" as const;
}

export function ask<T>(
  schema: z.ZodType<T>,
  name: string,
  instructions: string,
  input: unknown,
  budget: number,
) {
  return Effect.gen(function* () {
    if (!process.env.OPENAI_API_KEY)
      return yield* Effect.fail(
        new Problem("API generation is off. Use the free JSON import instead."),
      );
    // Only Effect retries. Never repeat a request for rejected input or quota errors.
    const client = new OpenAI({ maxRetries: 0 });
    const failed = () =>
      new Problem(
        "AI request failed. Check the model and key, or try a shorter selection.",
      );
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        client.responses.parse(
          {
            model: process.env.OPENAI_MODEL || "gpt-5.4-mini",
            store: false,
            max_output_tokens: budget,
            instructions,
            input: JSON.stringify(input),
            text: { format: zodTextFormat(schema, name) },
          },
          { signal },
        ),
      catch: failure,
    }).pipe(
      Effect.timeout("48 seconds"),
      Effect.retry({
        times: 1,
        schedule: Schedule.spaced("500 millis"),
        while: (error) => error === "temporary",
      }),
      Effect.mapError((error) =>
        error === "quota"
          ? new Problem("OpenAI quota or rate limit reached. Try again later.")
          : failed(),
      ),
    );
    if (response.status !== "completed" || !response.output_parsed)
      return yield* Effect.fail(failed());
    return response.output_parsed as T;
  });
}
