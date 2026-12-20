import { Context, Effect } from "effect";
import { ask } from "./ai";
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
  model?: import("./models").ModelChoice,
) => Effect.Effect<{ title: string; cards: Question[] }, Problem>;

export const CardGenerator = Context.Service<Generator>("recall/CardGenerator");

export const generate: Generator = Effect.fnUntraced(function* (
  text: string,
  items: Item[],
  replace?: Item,
  model?: import("./models").ModelChoice,
) {
  const { title, cards } = yield* ask(
    result,
    "study_cards",
    rules +
      " Give the source a short, descriptive title. Prefer existing topic names when they fit. For Connections questions supply exactly two topic tags, one for each concept being connected. " +
      (replace
        ? "For this single replacement, skip the sequence. Ask a simpler question about the same target idea using familiar language. Reduce it to one step, with only the key point needed to answer. Choose the type that fits."
        : ""),
    {
      source: text,
      previous: related(text, items),
      target: replace?.question,
      avoid:
        replace &&
        items.filter((c) => c.source === replace.source).map((c) => c.question),
    },
    6500,
    model,
  );
  return yield* Effect.try({
    try: () => {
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
    catch: () => new Problem("Generation failed. Try a shorter selection."),
  });
});
