import assert from "node:assert/strict";
import test from "node:test";
import { empty, type Attempt, action } from "../lib/model";
import { changeTopic, indexTopics } from "../lib/topics";
import {
  byTopic,
  recordQuiz,
  understanding,
  practiceContext,
} from "../lib/understanding";

function answers(grades: string): Attempt[] {
  return [...grades].map((g, i) => ({
    id: crypto.randomUUID(),
    at: i ? "2026-01-02T00:01:00Z" : "2026-01-01T23:59:00Z",
    mode: "practice",
    topicIds: [],
    concept: "Example " + i,
    grade: g === "+" ? "correct" : g === "-" ? "incorrect" : "partial",
  }));
}

test("topic levels account for partial credit, sample size, variety and local study days", () => {
  const result = (grades: string) => understanding(answers(grades), "UTC");
  assert.equal(result("").score, null);
  assert.equal(result("+++").level, "Getting started");
  assert.equal(result("+?--").score, 38);
  assert.equal(result("++--").level, "Needs practice");
  assert.equal(result("+++--").level, "Developing");
  assert.equal(result("++++-").level, "Strong");
  assert.equal(
    understanding(answers("++++-"), "America/New_York").level,
    "Developing",
  );
  assert.equal(
    understanding(
      answers("++++").map((a) => ({ ...a, concept: "Time" })),
      "UTC",
    ).level,
    "Developing",
  );
  assert.equal(result("----++++++++++").score, 100);
});

test("new evidence clears a missed concept, merging deduplicates, deletion unlinks scores", () => {
  const data = empty("UTC");
  const [id, into] = [crypto.randomUUID(), crypto.randomUUID()];
  data.topics = [
    { id, name: "Choices", aliases: [] },
    { id: into, name: "Decisions", aliases: [] },
  ];
  data.attempts = answers("-+");
  for (const a of data.attempts) a.topicIds = [id, into];
  assert.deepEqual(practiceContext(data, id)?.revisit, ["Example 0"]);
  data.attempts[1].concept = "example 0";
  assert.deepEqual(practiceContext(data, id)?.revisit, []);
  changeTopic(data, { op: "mergeTopic", id, into });
  indexTopics(data);
  assert.equal(byTopic(data)[0].total, 2);
  assert.deepEqual(data.attempts[0].topicIds, [into]);
  changeTopic(data, { op: "deleteTopic", id: into });
  indexTopics(data);
  assert.equal(byTopic(data).length, 0);
  assert.equal(data.attempts[0].concept, undefined);
});

test("topic practice is idempotent and accepts only valid targets without storing responses", () => {
  const d = empty("UTC");
  const topic = crypto.randomUUID();
  const op = action.parse({
    op: "recordQuiz",
    mode: "practice",
    concept: "Choice",
    id: crypto.randomUUID(),
    from: { topic },
    grade: "incorrect",
    answer: "unsaved",
  });
  assert.equal(op.op, "recordQuiz");
  assert.throws(() => recordQuiz(d, op, new Date()), /no longer/);
  d.topics.push({ id: topic, name: "Decision making", aliases: [] });
  assert.throws(
    () => recordQuiz(d, { ...op, mode: "written" }, new Date()),
    /Invalid/,
  );
  recordQuiz(d, op, new Date());
  recordQuiz(d, op, new Date());
  assert.equal(d.attempts.length, 1);
  assert.equal(JSON.stringify(d).includes("unsaved"), false);
});
