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

test("only Mini Instant retries temporary errors and provider details stay private", async (t) => {
  process.env.OPENAI_API_KEY = "synthetic";
  process.env.OPENAI_BASE_URL = "https://example.invalid/v1";
  let status = 503;
  const stub = t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: { message: "SYNTHETIC_PROVIDER_DETAIL" } },
      { status },
    ),
  );
  for (const [model, code, attempts] of [
    ["gpt-5.4-mini", 503, 2],
    ["gpt-5.4-mini", 429, 1],
    ["gpt-5.4-mini", 400, 1],
    ["astra-high", 503, 1],
    ["astra-high", 429, 1],
    ["mini-high", 503, 1],
  ] as const) {
    const program = Effect.flip(generate(input.text, [], undefined, model));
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

test("shared conversation capture strips tracking, excludes hidden turns and produces drafts without storing the original", async (t) => {
  const url = "https://chatgpt.com/share/" + crypto.randomUUID();
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (address: string, init: RequestInit) => {
      assert.equal(address, url);
      assert.equal(init.redirect, "error");
      return new Response(`<title>ChatGPT - Markets</title>
    <aside><div data-user-message-bubble="true">Other conversations</div></aside>
    <div data-user-message-bubble="true">What changes?</div>
    <div data-turn-response="analysis"><div data-response-body>Intermediate</div></div>
    <div data-turn-response="answer"><div data-final-response>
    <div data-response-body>Incentives matter.<button>Copy</button><span hidden>Secret</span></div>
    </div></div>`);
    },
  );
  const data = empty("UTC");
  const result = await Effect.runPromise(
    prepare({ ...input, text: url + "?tracking=1", link: true }, data).pipe(
      Effect.provideService(CardGenerator, (text) => {
        assert.equal(
          text,
          "User: What changes?\n\nAssistant: Incentives matter.",
        );
        return Effect.succeed(deck);
      }),
    ),
  );
  assert.equal(result.source.title, "Markets");
  assert.equal(result.source.method, "link");
  assert.equal(result.body, undefined);
  assert.deepEqual(result.cards, deck.cards);
  assert.ok(
    Exit.isFailure(
      await Effect.runPromiseExit(fetchShare(url.replace("/share/", "/c/"))),
    ),
  );
  assert.equal(fetch.mock.callCount(), 1);
});
