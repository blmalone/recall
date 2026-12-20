import test from "node:test";
import assert from "node:assert/strict";
import { empty, type Item } from "../lib/model";
import { scheduler } from "../lib/schedule";
import { indexTopics, changeTopic, findTopic } from "../lib/topics";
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
  indexTopics(data);
  return data;
}

test("imports and future aliases share an identity", async () => {
  const data = await example(),
    card = data.cards[0],
    id = findTopic(data.topics, "RL")?.id;
  assert.equal(data.topics.length, 2);
  assert.deepEqual(card.tags, ["Reinforcement Learning", "Incentives"]);
  assert.equal(card.topicIds?.[0], id);
  assert.deepEqual(data.sources[0].topicIds, card.topicIds);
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
  rl.custom = true;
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
  assert.equal(data.connections.length, 2);
  assert.ok(data.connections.every((c) => c.from === ml.id));
  changeTopic(data, { op: "deleteTopic", id: ml.id });
  indexTopics(data);
  indexTopics(data);
  assert.deepEqual(card.tags, ["Incentives"]);
  assert.equal(data.connections.length, 0);
  assert.deepEqual(card.memory, memory);
  assert.deepEqual(data.sources[0].topicIds, [incentives.id]);
});
