import test from "node:test";
import assert from "node:assert/strict";
import { Effect, Exit } from "effect";
import { CardGenerator, generate } from "../lib/generate";
import { empty } from "../lib/model";
import { prepare } from "../lib/prepare";
import { parseDeck } from "../lib/imports";
import { fetchShare } from "../lib/shared";
import sample from "../docs/cards.json";

const deck = parseDeck(JSON.stringify(sample));
const input = {
  op: "generate",
  text: deck.cards[0].excerpt,
  title: "",
  store: false,
  link: false,
} as const;

test("an injected generator runs only for new text and never for JSON", async () => {
  const data = empty("UTC");
  let calls = 0;
  const provide = Effect.provideService(CardGenerator, (text) => {
    calls++;
    assert.equal(text, input.text);
    return Effect.succeed(deck);
  });
  const program = prepare(input, data).pipe(provide);
  assert.equal(calls, 0);
  const draft = await Effect.runPromise(program);
  assert.equal(draft.body, undefined);
  assert.deepEqual(draft.cards, deck.cards);
  data.sources.push(draft.source);
  const duplicate = await Effect.runPromise(Effect.flip(program));
  assert.match(duplicate.message, /Already imported/);
  const manual = await Effect.runPromise(
    prepare({ op: "cards", deck }, data).pipe(provide),
  );
  assert.equal(manual.source.method, "cards");
  assert.equal(calls, 1);
});

test("generation retries a temporary failure once, skips quota and input errors and hides provider details", async (t) => {
  process.env.OPENAI_API_KEY = "synthetic";
  process.env.OPENAI_BASE_URL = "https://example.invalid/v1";
  let status = 503;
  const stub = t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: { message: "SYNTHETIC_PROVIDER_DETAIL" } },
      { status },
    ),
  );
  const program = Effect.flip(generate(input.text, []));
  for (const [code, attempts] of [
    [503, 2],
    [429, 1],
    [400, 1],
  ]) {
    status = code;
    stub.mock.resetCalls();
    const error = await Effect.runPromise(program);
    assert.equal(stub.mock.callCount(), attempts);
    assert.match(error.message, code === 429 ? /quota/ : /AI request failed/);
    assert.doesNotMatch(error.message, /SYNTHETIC_PROVIDER_DETAIL/);
  }
});

test(
  "interrupting a shared link import aborts the fetch",
  { timeout: 3000 },
  async (t) => {
    const started = Promise.withResolvers<AbortSignal>();
    t.mock.method(
      globalThis,
      "fetch",
      (_url: string, { signal }: { signal: AbortSignal }) => {
        started.resolve(signal);
        return new Promise<Response>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      },
    );
    const controller = new AbortController();
    const result = Effect.runPromiseExit(
      fetchShare("https://chatgpt.com/share/" + crypto.randomUUID()),
      { signal: controller.signal },
    );
    const request = await started.promise;
    controller.abort();
    assert.ok(Exit.hasInterrupts(await result));
    assert.ok(request.aborted);
  },
);
