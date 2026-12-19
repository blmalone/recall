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
export async function generate(text: string, items: Item[], replace?: Item) {
  if (!process.env.OPENAI_API_KEY)
    throw new Problem(
      "API generation is off. Use the free JSON import instead.",
    );
  const client = new OpenAI({ maxRetries: 1, timeout: 48000 });
  try {
    const response = await client.responses.parse({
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
    });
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
            "Check the source. No matching quotation was found. " + card.warning
          ).slice(0, 500);
        }
        return card;
      }),
    };
  } catch (err) {
    if (err instanceof OpenAI.APIError && err.status === 429)
      throw new Problem(
        "OpenAI quota or rate limit reached. Try later or use JSON cards.",
      );
    throw new Problem(
      "Generation failed. Check the API key and model, or try a shorter selection.",
    );
  }
}
