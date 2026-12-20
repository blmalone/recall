import { parse } from "partial-json";
import { selectModel, type ModelChoice } from "./models";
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

export type Preview = (text: string) => void;
export function ask<T>(
  schema: z.ZodType<T>,
  name: string,
  instructions: string,
  input: unknown,
  budget: number,
  choice?: ModelChoice,
  preview?: Preview,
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
    const prompt = JSON.stringify(input);
    const { model, effort } = selectModel(
      choice,
      typeof input === "object" && input && "question" in input
        ? String(input.question)
        : prompt,
    );
    const params = {
      model,
      store: false,
      reasoning: effort ? { effort } : undefined,
      max_output_tokens:
        budget +
        (effort
          ? { low: 3000, medium: 3000, high: 6500, xhigh: 9500, max: 12000 }[
              effort
            ]
          : 0),
      instructions,
      input: prompt,
      text: { format: zodTextFormat(schema, name) },
    };
    const timeout = effort ? 105000 : 48000;
    let started = false;
    const parsed = yield* Effect.tryPromise({
      try: async (signal) => {
        if (!preview) {
          const response = await client.responses.parse(params, { signal });
          if (response.status !== "completed" || !response.output_parsed)
            throw failed();
          return response.output_parsed as T;
        }
        const events = await client.responses.create(
          { ...params, stream: true },
          { signal },
        );
        let raw = "",
          last = "";
        for await (const event of events) {
          if (event.type === "response.completed")
            return schema.parse(JSON.parse(raw));
          if (event.type !== "response.output_text.delta") continue;
          started = true;
          raw += event.delta;
          // Only expose the answer while it arrives, never the hidden quiz keys.
          let part: { text?: unknown; reply?: unknown } | undefined;
          try {
            part = parse(raw);
          } catch {
            continue;
          }
          const text = name === "tutor_reply" ? part?.reply : part?.text;
          if (typeof text === "string" && text !== last) {
            preview(text);
            last = text;
          }
        }
        throw failed();
      },
      catch: failure,
    }).pipe(
      Effect.timeout(timeout),
      Effect.retry({
        times: effort ? 0 : 1,
        schedule: Schedule.spaced("500 millis"),
        while: (error) => !started && error === "temporary",
      }),
      Effect.mapError((error) =>
        error === "quota"
          ? new Problem("OpenAI quota or rate limit reached. Try again later.")
          : failed(),
      ),
    );
    return parsed as T;
  });
}
