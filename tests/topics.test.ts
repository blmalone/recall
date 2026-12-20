import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { empty, type Item } from "../lib/model";
import { scheduler } from "../lib/schedule";
import { teach } from "../lib/learn";
import {
  indexTopics,
  changeTopic,
  findTopic,
  recommendations,
} from "../lib/topics";
import sample from "../docs/cards.json";

async function example() {
  const data = empty("UTC");
  const id = crypto.randomUUID(),
    source = crypto.randomUUID(),
    now = new Date();
  const s = await scheduler(90);
  const card: Item = {
    ...sample.cards[0],
    type: "Connections",
    id,
    source,
    status: "draft",
    added: now.toISOString(),
    memory: s.newCard({ now, cardId: id }),
    tags: ["RL", "reinforcement-learning", "Incentives"],
  };
  data.cards.push(card);
  data.sources.push({
    id: source,
    created: card.added,
    count: 1,
    stored: false,
    title: sample.title,
    hash: "example",
    method: "cards",
  });
  data.plans.push({
    id: crypto.randomUUID(),
    topic: "reinforcement learning",
    chapters: ["Choice", "Actions", "Policies"],
    completed: [],
  });
  indexTopics(data);
  return data;
}

test("existing plans, imports and future aliases share an identity and reject duplicate plans before generation", async () => {
  const data = await example(),
    card = data.cards[0],
    id = data.plans[0].topicId;
  assert.equal(data.topics.length, 2);
  assert.deepEqual(card.tags, ["Reinforcement Learning", "Incentives"]);
  assert.equal(card.topicIds?.[0], id);
  assert.deepEqual(data.sources[0].topicIds, card.topicIds);
  await assert.rejects(
    Effect.runPromise(teach({ op: "plan", topic: "rl", beginner: true }, data)),
    /already have a plan/,
  );
  assert.ok(id);
  changeTopic(data, {
    op: "editTopic",
    id,
    name: "Learning from Rewards",
    aliases: ["Reward Learning"],
  });
  card.tags = ["reward learning", "rl", "Reinforcement Learning"];
  indexTopics(data);
  assert.deepEqual(card.topicIds, [id]);
  assert.deepEqual(card.tags, ["Learning from Rewards"]);
  assert.equal(findTopic(data.topics, "RL")?.id, id);
  assert.equal(data.plans[0].topic, "Learning from Rewards");
});

test("connections follow approved cards and manual links survive a merge without changing review state", async () => {
  const data = await example(),
    card = data.cards[0],
    memory = structuredClone(card.memory);
  const [rl, incentives] = data.topics;
  assert.equal(data.connections.length, 0);
  card.status = "active";
  indexTopics(data);
  assert.equal(data.connections[0].card, card.id);
  assert.throws(
    () =>
      changeTopic(data, {
        op: "editTopic",
        id: incentives.id,
        name: "RL",
        aliases: [],
      }),
    /Merge/,
  );
  card.tags = ["ML", "Incentives"];
  indexTopics(data);
  const ml = data.topics[2];
  changeTopic(data, {
    op: "connect",
    id: rl.id,
    to: incentives.id,
    note: "Rewards affect choices.",
  });
  changeTopic(data, { op: "mergeTopic", id: rl.id, into: ml.id });
  indexTopics(data);
  assert.equal(findTopic(data.topics, "RL")?.id, ml.id);
  assert.equal(data.plans[0].topicId, ml.id);
  assert.equal(data.connections.length, 2);
  assert.ok(data.connections.every((c) => c.from === ml.id));
  changeTopic(data, { op: "deleteTopic", id: ml.id });
  indexTopics(data);
  indexTopics(data);
  assert.equal(data.plans.length, 1);
  assert.equal(data.plans[0].topicId, null);
  assert.deepEqual(card.tags, ["Incentives"]);
  assert.equal(data.connections.length, 0);
  assert.deepEqual(card.memory, memory);
  assert.deepEqual(data.sources[0].topicIds, [incentives.id]);
});

test("recommendations exclude drafts, aliases and current plans and prioritize recently missed concepts", async () => {
  const data = await example();
  data.plans[0].suggestions = ["RL", "game theory", "Game Theory"];
  data.plans[0].completed.push({
    text: "A choice",
    score: 1,
    missed: ["trade-offs"],
    saved: 0,
  });
  const names = recommendations(data).map((r) => r.name);
  assert.equal(names[0], "Trade-offs");
  assert.equal(names.filter((n) => n === "Game Theory").length, 1);
  assert.ok(!names.includes("Reinforcement Learning"));
  assert.ok(!names.includes("Incentives"));
});
