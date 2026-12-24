import test from "node:test";
import assert from "node:assert/strict";
import { shift } from "../lib/calendar";
import { briefFacts, type BriefInput } from "../lib/brief-facts";
import { interpret, model } from "../lib/brief-model";
import { buildModel } from "../lib/metrics";
import { overnight } from "../lib/overnight";
import { sample } from "./fixtures";

const today = "2026-04-08";
const day = (n: number) => shift(today, -n);
function sampleInput(): BriefInput {
  return {
    today,
    zone: "America/New_York",
    mood: {},
    work: {},
    tests: [],
    habits: [],
    workouts: [],
  };
}

test("brief facts use local workout days, same-input tests, observed ratings and no private labels", () => {
  const data = sampleInput();
  assert.deepEqual(briefFacts(data), []);
  const privateHabit = {
    name: "hidden-habit",
    values: { [today]: 1, [day(1)]: 2 },
    skipped: [today],
  };
  data.habits.push(privateHabit);
  data.workouts.push({ start: today + "T01:00:00Z", minutes: 37, sets: 10 });
  data.mood = { [day(0)]: 3, [day(32)]: 4, [day(33)]: 2, [day(-1)]: 1 };
  for (let i = 8; i >= 0; i--)
    data.tests.push({
      day: day(i),
      reaction: i > 6 ? 950 : 230,
      input: i > 6 ? "mouse" : "touch",
      matches: null,
      digit_span: null,
      alertness: 3,
    });
  const facts = briefFacts(data);
  assert.doesNotMatch(JSON.stringify(facts), /hidden-habit|950|2026-|mouse/);
  assert.match(
    facts.find((f) => f.metric === "training")?.detail ?? "",
    /Yesterday 37 min/,
  );
  assert.match(
    facts.find((f) => f.metric === "reaction")?.detail ?? "",
    /Today 230 ms · prior 30 days 230 ms avg \(6 days\)/,
  );
  assert.equal(facts.find((f) => f.metric === "logged")?.detail, "Yesterday 1");
  assert.equal(facts.find((f) => f.metric === "mood")?.detail, "Today 3/5");
  assert.equal(facts.filter((f) => f.paired).length, 0);
});

test("next-day comparisons omit sparse, missing and single-day-sensitive outcomes", () => {
  const data = sampleInput();
  data.hevyThrough = day(1);
  for (let i = 20; i > 0; i--) {
    if (i % 2 === 0)
      data.workouts.push({
        start: day(i) + "T15:00:00Z",
        minutes: 42,
        sets: 12,
      });
    if (i !== 4) data.work[day(i - 1)] = i % 2 === 0 ? 5 : 3;
  }
  const paired = () => briefFacts(data).find((f) => f.paired);
  assert.match(
    paired()?.detail ?? "",
    /5\/5 avg \(9 days\).*3\/5 \(10 days\).*71 dates unpaired/,
  );
  for (const d of Object.keys(data.work)) data.work[d] = 3;
  data.work[day(1)] = 5;
  assert.equal(paired(), undefined);
  data.hevyThrough = day(19);
  assert.equal(paired(), undefined);
});

test("a stale export does not label later unobserved dates as workout-free", () => {
  const input = sampleInput();
  input.workouts = [{ start: day(5) + "T13:00Z", minutes: 36, sets: 9 }];
  assert.equal(briefFacts(input).length, 1);
  assert.match(briefFacts(input)[0].detail, /5 days ago/);
  input.workouts[0].start = day(9) + "T13:00Z";
  assert.deepEqual(briefFacts(input), []);
});

test("the on-device note uses available ring data and keeps associations separate", () => {
  const data = sample();
  data.ring = {};
  data.workouts = [];
  assert.equal(overnight(buildModel(data, today)), undefined);
  data.ring[today] = { hrv: 40, sleep: 425 };
  assert.match(overnight(buildModel(data, today))?.summary ?? "", /7h 05m/);
  data.focus = {};
  for (let i = 30; i >= 1; i--) {
    data.ring[day(i)] = { hrv: 60, sleep: i % 2 === 0 ? 460 : 390 };
    data.focus[day(i)] = {
      reaction: {
        recorded: day(i) + "T10:00Z",
        revision: "test",
        input: "touch",
        alertness: 3,
        reaction: i % 2 === 0 ? 225 : 250,
        taps: 33,
        missed: 1,
        slow: 0,
        early: 0,
      },
    };
  }
  const note = overnight(buildModel(data, today));
  assert.match(note?.summary ?? "", /HRV was 40 ms, 20 ms below your average/);
  assert.match(note?.pair ?? "", /25 ms faster/);
  assert.match(note?.evidence.at(-1)?.detail ?? "", /15 days.*15 days/);
  data.ring[today] = { hrv: 60, sleep: 390 };
  const short = overnight(buildModel(data, today));
  assert.match(short?.pair ?? "", /25 ms slower after less than/);
  data.ring[today] = { hrv: 42, sleep: 345 };
  const change = overnight(buildModel(data, today));
  assert.match(change?.summary ?? "", /You slept 5h 45m/);
  assert.match(change?.pair ?? "", /HRV was 42 ms/);
  assert.deepEqual(
    change?.evidence.map((f) => f.metric),
    ["sleep", "hrv"],
  );
});

test("a brief must come from Astra, cite real observations and stay within its evidence", async () => {
  const before = process.env.OPENAI_API_KEY;
  const original = globalThis.fetch;
  const input = sampleInput();
  input.mood[today] = 4;
  const facts = briefFacts(input);
  const valid = {
    headline: "Your starting point",
    insight: "You logged how you felt today.",
    watch: "Compare it with your next rating.",
    evidence: [0],
  };
  const message = (data: unknown) => ({
    type: "message",
    content: [{ type: "output_text", text: JSON.stringify(data) }],
  });
  const body = { status: "completed", model, output: [message(valid)] };
  let response: unknown = body;
  let calls = 0;
  globalThis.fetch = async () => {
    ++calls;
    return Response.json(response);
  };
  try {
    delete process.env.OPENAI_API_KEY;
    await assert.rejects(interpret(facts));
    process.env.OPENAI_API_KEY = "test";
    await assert.rejects(interpret([]));
    await assert.rejects(interpret(Array(21).fill(facts[0])));
    await assert.rejects(
      interpret([{ ...facts[0], detail: "x".repeat(3601) }]),
    );
    assert.equal(calls, 0);
    for (const bad of [
      { ...body, status: "incomplete" },
      { ...body, model: model + "-mini" },
      { ...body, output: [] },
      {
        ...body,
        output: [{ type: "message", content: [{ type: "refusal" }] }],
      },
      ...[
        { evidence: [-1] },
        { evidence: [3] },
        { evidence: [] },
        { insight: "Your mood rating was 3/5." },
        { headline: "Your sleep improved" },
        { watch: "Change your medication." },
        { watch: "Read https://example.org" },
        { watch: "Try this <script>" },
      ].map((change) => ({
        ...body,
        output: [message({ ...valid, ...change })],
      })),
    ]) {
      response = bad;
      await assert.rejects(interpret(facts));
    }
    response = { ...body, model: model + "-2026-12-10" };
    assert.deepEqual(await interpret(facts), { ...valid, evidence: facts });
  } finally {
    globalThis.fetch = original;
    if (before == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = before;
  }
});

test("alertness is paired with its own reaction check and excludes other devices", () => {
  const data = sampleInput();
  for (let d = 22; d >= 0; d--) {
    const test = {
      day: day(d),
      input: d > 14 ? "mouse" : "touch",
      alertness: 2,
      reaction: null,
      matches: 41,
      digit_span: null,
    };
    data.tests.push(test);
    data.tests.push({
      ...test,
      alertness: d % 2 === 0 ? 5 : 2,
      reaction: d > 14 ? 880 : d % 2 === 0 ? 210 : 245,
      matches: null,
    });
  }
  const result = briefFacts(data).find((f) => f.paired);
  assert.equal(result?.label, "Alertness and reaction time");
  assert.match(
    result?.detail ?? "",
    /210 ms avg \(8 days\).*245 ms \(7 days\)/,
  );
  assert.doesNotMatch(result?.detail ?? "", /880/);
});

test("recovery connects yesterday’s activity and a consistently tracked habit to the next morning on device", () => {
  const d = sample();
  d.workouts = [];
  d.ring = {};
  d.sources = {};
  d.habits = [
    { id: "book", name: "Reading", values: {} },
    { id: "untouched", name: "Unused", values: {} },
  ];
  for (let i = 1; i <= 90; i++) {
    const trained = i % 2 === 1,
      read = i % 3 === 1;
    d.ring[day(i)] = {
      ...d.ring[day(i)],
      ringWorkouts: trained ? 1 : 0,
      steps: 8900,
      nonWear: 12,
    };
    d.ring[day(i - 1)] = {
      ...d.ring[day(i - 1)],
      hrv: trained ? 55 : 60,
      sleep: read ? 470 : 442,
    };
    d.habits[0].values[day(i)] = read ? 1 : 0;
  }
  const summary = overnight(buildModel(d, today));
  assert.match(summary?.pair ?? "", /5 ms lower after a logged workout/);
  const sleep = summary?.evidence.find(
    (f) => f.label === "Reading and sleep that night",
  );
  assert.match(sleep?.detail ?? "", /30 mornings.*60 mornings/);
  assert.ok(!summary?.evidence.some((f) => f.label.includes("Unused")));
  d.habits[0].skipped = [day(1)];
  assert.ok(
    !overnight(buildModel(d, today))?.evidence.some((f) =>
      f.label.includes("Reading"),
    ),
  );
});

test("daily wearable facts use waking dates, omit partial days, and pair logged workouts with the next morning", () => {
  const data = sampleInput();
  const ring: import("../lib/types").Ring = {};
  data.hevyThrough = day(1);
  for (let i = 0; i <= 90; i++) {
    ring[day(i)] = {
      sleep: i % 2 ? 399 : 462,
      hrv: i % 2 ? 55 : 76,
      rhr: 52,
      steps: i ? 7100 : 969696,
      stress: i ? 120 : 41111,
    };
    if (i > 0 && i % 2 === 0)
      data.workouts.push({ start: day(i) + "T13:00Z", minutes: 32, sets: 8 });
    if (i > 0) data.mood[day(i)] = i % 2 ? 3 : 4;
  }
  ring[day(-1)] = { hrv: 5555 };
  delete ring[day(5)].hrv;
  const facts = briefFacts(data, ring);
  const find = (metric: string, paired = false) =>
    facts.find((f) => f.metric === metric && !!f.paired === paired);
  assert.doesNotMatch(JSON.stringify(facts), /969696|41111|5555/);
  assert.equal(find("steps")?.through, day(1));
  assert.equal(find("stress")?.through, day(1));
  assert.match(find("hrv")?.detail ?? "", /^Today · 76 ms.*29 days/);
  assert.equal(find("hrv", true)?.through, today);
  assert.match(
    find("hrv", true)?.detail ?? "",
    /55 ms avg \(44 days\).*76 ms \(45 days\).*1 unpaired/,
  );
  const sleepMood = facts.find(
    (f) => f.metric === "mood" && f.overlay === "sleep",
  );
  assert.ok(sleepMood?.oura);
  assert.equal(sleepMood.through, day(1));
  assert.match(sleepMood.detail, /4\/5 avg \(45 days\).*3\/5 \(45 days\)/);
  assert.ok(!briefFacts(data).some((f) => f.oura));
});

test("the writer accepts cited ring measurements and rejects claims with missing evidence", async () => {
  const before = process.env.OPENAI_API_KEY;
  const initial = globalThis.fetch;
  const data = sampleInput();
  data.mood[today] = 4;
  const facts = briefFacts(data, { [today]: { hrv: 57, readiness: 80 } });
  const index = facts.findIndex((f) => f.metric === "hrv");
  let line = "Your HRV was 57 ms.";
  let evidence = [index];
  try {
    process.env.OPENAI_API_KEY = "synthetic";
    globalThis.fetch = async () =>
      Response.json({
        status: "completed",
        model,
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  headline: "Overnight readings",
                  insight: line,
                  watch: "Compare tomorrow’s reading.",
                  evidence,
                }),
              },
            ],
          },
        ],
      });
    assert.equal((await interpret(facts)).evidence[0].metric, "hrv");
    line = "Your resting heart rate fell.";
    await assert.rejects(interpret(facts), /Unsupported wearable/);
    line = "Your readiness rose.";
    await assert.rejects(interpret(facts), /Unsupported wearable/);
    line = "Your HRV was low.";
    evidence = [0];
    await assert.rejects(interpret(facts), /Unsupported wearable/);
    line = "Your sleep suggests an infection.";
    await assert.rejects(interpret(facts));
  } finally {
    globalThis.fetch = initial;
    if (before == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = before;
  }
});
