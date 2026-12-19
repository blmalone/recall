import { Context, Effect, Schedule } from "effect";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import {
  question,
  kinds,
  normalized,
  Problem,
  type Item,
  type Question,
} from "./model";
import { rules } from "./imports";
import { createHash } from "node:crypto";

export const fingerprint = (text: string) =>
  createHash("sha256")
    .update(
      normalized(
        text.replace(/^(?:user|assistant|you said|chatgpt said):\s*/gim, ""),
      ),
    )
    .digest("hex");
const tokens = (s: string) =>
  new Set(
    normalized(s)
      .match(/[\p{L}\d]{4,}/gu)
      ?.filter(
        (w) =>
          ![
            "this",
            "that",
            "what",
            "with",
            "does",
            "would",
            "which",
            "from",
            "have",
            "they",
            "when",
            "about",
            "could",
            "their",
            "there",
            "should",
            "then",
            "into",
          ].includes(w),
      ),
  );
export function related(text: string, items: Item[]) {
  const terms = tokens(text);
  return items
    .filter((c) => c.status === "active" && c.memory.reps)
    .map((c) => {
      const words = tokens([c.question, ...c.tags, ...c.keyPoints].join(" "));
      const score =
        Array.from(words).filter((w) => terms.has(w)).length /
        Math.sqrt(words.size || 1);
      return { score, question: c.question, tags: c.tags };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ question, tags }) => ({ question, tags }));
}
export function unique(cards: Question[], items: Item[]) {
  const known = new Set(items.map((c) => normalized(c.question)));
  return cards.filter((c) => {
    const key = normalized(c.question);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
}
const fields = z.object({
  question: z.string(),
  answer: z.string(),
  keyPoints: z.array(z.string()),
  type: z.enum(kinds),
  tags: z.array(z.string()),
  excerpt: z.string(),
  warning: z.string(),
});
const result = z.object({ title: z.string(), cards: z.array(fields) });
type Generator = (
  text: string,
  items: Item[],
  replace?: Item,
) => Effect.Effect<{ title: string; cards: Question[] }, Problem>;

export const CardGenerator = Context.Service<Generator>("recall/CardGenerator");

function failure(error: unknown) {
  if (error instanceof OpenAI.APIError) {
    if (error.status === 429) return "quota" as const;
    if (error.status && error.status >= 500) return "temporary" as const;
  }
  return "failed" as const;
}

export const generate: Generator = Effect.fnUntraced(function* (
  text: string,
  items: Item[],
  replace?: Item,
) {
  if (!process.env.OPENAI_API_KEY)
    return yield* Effect.fail(
      new Problem("API generation is off. Use the free JSON import instead."),
    );
  // Only Effect retries. Never repeat a request for rejected input or quota errors.
  const client = new OpenAI({ maxRetries: 0 });
  const failed = () =>
    new Problem(
      "Generation failed. Check the API key and model, or try a shorter selection.",
    );
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      client.responses.parse(
        {
          model: process.env.OPENAI_MODEL || "gpt-5.4-mini",
          store: false,
          max_output_tokens: 6500,
          instructions:
            rules +
            " Give the source a short, descriptive title. " +
            (replace
              ? "Return one improved question on the target concept with a different formulation."
              : ""),
          input: JSON.stringify({
            source: text,
            previous: related(text, items),
            target: replace?.question,
            avoid:
              replace &&
              items
                .filter((c) => c.source === replace.source)
                .map((c) => c.question),
          }),
          text: { format: zodTextFormat(result, "study_cards") },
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
        ? new Problem(
            "OpenAI quota or rate limit reached. Try later or use JSON cards.",
          )
        : failed(),
    ),
  );
  return yield* Effect.try({
    try: () => {
      if (response.status !== "completed" || !response.output_parsed)
        throw Error();
      const { title, cards } = response.output_parsed;
      return {
        title: title.trim().slice(0, 140),
        cards: cards.slice(0, replace ? 1 : 8).map((raw) => {
          const card = question.parse(raw);
          if (
            !card.excerpt ||
            !normalized(text).includes(normalized(card.excerpt))
          ) {
            card.excerpt = "";
            card.warning = (
              "Check the source. No matching quotation was found. " +
              card.warning
            ).slice(0, 500);
          }
          return card;
        }),
      };
    },
    catch: failed,
  });
});
