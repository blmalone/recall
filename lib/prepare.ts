import { Effect } from "effect";
import { CardGenerator, fingerprint, unique } from "./generate";
import {
  Problem,
  type Action,
  type Collection,
  type Question,
  type Source,
} from "./model";
import { fetchShare } from "./shared";

export type Prepared = { source: Source; cards: Question[]; body?: string };
export const prepare = Effect.fnUntraced(function* (
  input: Extract<Action, { op: "generate" | "cards" }>,
  data: Collection,
) {
  const manual = input.op === "cards";
  const { text, title } = manual
    ? {
        text: input.deck.cards.map((c) => c.question).join("\n"),
        title: input.deck.title,
      }
    : input.link
      ? yield* fetchShare(input.text)
      : input;
  if (text.length > 90000)
    return yield* Effect.fail(
      new Problem("Select a shorter section (up to 90,000 characters)."),
    );
  const hash = fingerprint(text);
  if (data.sources.some((s) => s.hash === hash))
    return yield* Effect.fail(
      new Problem("Already imported. Check your library or pending questions."),
    );
  const generate = yield* CardGenerator;
  const result = manual
    ? input.deck
    : yield* generate(text, data.cards, undefined, data.settings.quizModel);
  const cards = unique(result.cards, data.cards);
  if (!cards.length)
    return yield* Effect.fail(
      new Problem(
        result.cards.length
          ? "These questions already exist."
          : "No lasting concepts found. Try a more substantive selection.",
      ),
    );
  const source: Source = {
    id: crypto.randomUUID(),
    hash,
    title: title || result.title || "Untitled notes",
    count: cards.length,
    created: new Date().toISOString(),
    stored: !manual && input.store,
    method: manual ? "cards" : input.link ? "link" : "text",
  };
  return { source, cards, body: source.stored ? text : undefined };
});

export const regenerate = Effect.fnUntraced(function* (
  id: string,
  data: Collection,
  body?: string,
) {
  const target = data.cards.find((c) => c.id === id && c.status === "draft");
  if (!target || !(body || target.excerpt))
    return yield* Effect.fail(
      new Problem(
        "Regeneration requires a retained excerpt or original source.",
      ),
    );
  const generate = yield* CardGenerator;
  const result = yield* generate(
    body || target.excerpt,
    data.cards,
    target,
    data.settings.quizModel,
  );
  const replacement = unique(result.cards, data.cards)[0];
  if (!replacement)
    return yield* Effect.fail(
      new Problem("No distinct replacement found. Try editing this question."),
    );
  return replacement;
});
