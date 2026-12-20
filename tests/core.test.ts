import test from "node:test";
import assert from "node:assert/strict";
import { day, empty, queue, studyOrder, type Item } from "../lib/model";
import { scheduler, metrics, rate, revert } from "../lib/schedule";
import { readFileSync } from "node:fs";
import { extract, parseDeck, prompt } from "../lib/imports";
import { related, unique, fingerprint } from "../lib/generate";
import { readHTML, shareURL } from "../lib/shared";
import sample from "../docs/cards.json";

const now = new Date("2026-03-08T04:59:00Z");
const zone = "America/New_York";
const q = parseDeck(JSON.stringify(sample)).cards[0];
async function setup() {
  const s = await scheduler(90),
    data = empty(zone);
  for (let i = 0; i < 7; i++) {
    const id = crypto.randomUUID();
    data.cards.push({
      ...q,
      id,
      source: "example",
      added: now.toISOString(),
      status: "active",
      memory: s.newCard({ now, cardId: id }),
    });
  }
  return { data, s };
}
test("new cards build up within each import while already scheduled reviews stay first", async () => {
  const { data, s } = await setup();
  const [hard, simple, why, later, next, due, suspended] = data.cards;
  hard.type = "Connections";
  simple.type = "Recall";
  why.type = "Reasoning";
  later.type = "Application";
  next.type = "Recall";
  later.source = next.source = "second";
  due.type = "Connections";
  suspended.status = "suspended";
  const history = [rate(s, due, 1, now, 90)];
  const order = queue(data, history, new Date(+now + 120000));
  assert.deepEqual(order.all, [due, simple, why, hard, next, later]);
  data.cards.slice(0, 5).forEach((c) => {
    c.status = "draft";
  });
  assert.deepEqual(studyOrder(data.cards, "draft"), [
    next,
    later,
    simple,
    why,
    hard,
  ]);
  assert.equal(data.cards[0], hard);
});
test("the downloadable ChatGPT prompt matches the in-app prompt", () => {
  assert.equal(readFileSync("docs/prompt.txt", "utf8").trim(), prompt.trim());
});
test("five new cards, due reviews independent, local midnight and undo", async () => {
  const { data, s } = await setup();
  const history = data.cards.slice(0, 5).map((c) => rate(s, c, 1, now, 90));
  const later = new Date(+now + 60000);
  assert.equal(day(now, zone), "2026-03-07");
  assert.equal(queue(data, history, now).all.length, 0);
  assert.equal(queue(data, history, later).fresh.length, 2);
  assert.equal(queue(data, history, later).due.length, 5);
  const last = history.pop();
  assert.ok(last);
  assert.throws(() => revert(data.cards[4], last, "wrong"));
  revert(data.cards[4], last, last.id);
  assert.equal(queue(data, history, now).fresh.length, 1);
  data.cards[4].status = "suspended";
  data.cards[5].status = "draft";
  assert.equal(queue(data, history, now).fresh[0].id, data.cards[6].id);
});
test("preview matches actual schedules after JSON roundtrip for all grades", async () => {
  const { data, s } = await setup();
  const card = data.cards[0];
  const e = rate(s, card, 3, now, 90);
  const later = new Date(+now + 10 * 86400000);
  const serialized = JSON.parse(JSON.stringify(data));
  const { intervals, retention } = metrics(s, serialized, [e], later);
  assert.ok(retention && retention < 100);
  for (const n of [1, 2, 3, 4] as const) {
    const copy: Item = structuredClone(serialized.cards[0]);
    const result = rate(s, copy, n, later, 90);
    assert.equal(
      +result.after.dueAt - +later,
      intervals[card.id][n - 1] * 1000,
    );
  }
});
test("export imports only the chosen branch and visible messages", () => {
  const msg = (text: string, parent?: string, role = "user") => ({
    parent,
    message: { author: { role }, content: { parts: [text] } },
  });
  const [entry] = extract([
    {
      current_node: "d",
      mapping: {
        a: msg("hidden", undefined, "system"),
        b: msg("prompt", "a"),
        c: msg("other", "b"),
        d: msg("reply", "b", "assistant"),
      },
    },
  ]);
  assert.equal(entry.text, "User: prompt\n\nAssistant: reply");
  assert.throws(() => extract({}));
});
test("shared links are constrained and only visible message text is read", () => {
  const id = crypto.randomUUID();
  assert.equal(
    shareURL("https://chatgpt.com/share/" + id + "?tracking=1"),
    "https://chatgpt.com/share/" + id,
  );
  for (const url of [
    "http://localhost",
    "https://chatgpt.com@evil.example",
    "https://chatgptXcom",
    "https://chatgpt.com/c",
  ])
    assert.throws(() => shareURL(url + "/share/" + id));
  assert.equal(
    readHTML(
      '<div data-message-author-role="assistant"><p>One &amp; two</p><button>Copy</button><script>hidden</script></div>',
    ).text,
    "Assistant: One & two",
  );
  assert.throws(() => readHTML("<title>Login</title>"));
});
test("invalid decks are rejected, duplicate questions and sources detected", async () => {
  const { data } = await setup();
  assert.throws(() => parseDeck('{"cards":[{}]}'));
  assert.throws(() => parseDeck("bad"));
  assert.equal(unique([q, q], []).length, 1);
  assert.equal(unique([q], data.cards).length, 0);
  assert.equal(
    fingerprint("User: HELLO\nAssistant: hello"),
    fingerprint("hello hello"),
  );
});
test("only studied, relevant questions and topic labels leave the collection", async () => {
  const { s, data } = await setup();
  assert.deepEqual(related("incentives", data.cards), []);
  rate(s, data.cards[0], 3, now, 90);
  assert.deepEqual(related("economic incentives", data.cards), [
    { question: q.question, tags: q.tags },
  ]);
  assert.deepEqual(related("geography", data.cards), []);
});
