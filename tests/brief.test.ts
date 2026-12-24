import test from "node:test";
import assert from "node:assert/strict";
import { shift } from "../lib/calendar";
import {
  prepareHistory,
  type History,
  type HistoryInput,
} from "../lib/brief-history";
import { interpret, model } from "../lib/brief-model";
import { buildModel } from "../lib/metrics";
import { overnight } from "../lib/overnight";
import { sample, exampleWorkout } from "./fixtures";

const today = "2026-04-08";
const day = (n: number) => shift(today, -n);
function sampleInput(): HistoryInput {
  return {
    today,
    settings: { zone: "America/New_York", weight: "kg" },
    journal: {},
    workRatings: {},
    focus: {},
    habits: [],
    workouts: [],
    includeDetails: false,
    connected: true,
    synced: `${today}T20:00Z`,
  };
}
const entry = (date: string) => ({
  recorded: `${date}T21:00Z`,
  revision: "fixture",
});
const emptyContext = { details: [], heightCm: undefined, weightKg: undefined };
function comparison(
  history: History,
  factor: string,
  outcome: string,
  lag: number,
) {
  const id = (name: string) =>
    history.catalog.series.findIndex((s) => s[2] === name);
  const result = history.investigate({
    checks: [
      {
        factor: id(factor),
        outcome: id(outcome),
        lag,
        window: "90",
        split: factor === "Hevy workouts" ? "logged" : "median",
      },
    ],
    daysAgo: [],
  });
  return result.facts.find((f) => f.paired);
}

test("history uses local workout days, same-input tests, observed ratings and no credentials", () => {
  const data = sampleInput();
  assert.deepEqual(prepareHistory(data).facts, []);
  data.workouts.push({
    ...exampleWorkout(today),
    start: `${today}T01:00:00Z`,
    minutes: 37,
  });
  data.journal[today] = {
    ...entry(today),
    entry: { mood: 3, note: "private text" },
  };
  data.journal[day(-1)] = { ...entry(day(-1)), entry: { mood: 5 } };
  for (let i = 8; i >= 0; i--) {
    data.focus[day(i)] = {
      reaction: {
        ...entry(day(i)),
        reaction: i > 6 ? 950 : 230,
        input: i > 6 ? "mouse" : "touch",
        alertness: 3,
        taps: 42,
        early: 0,
        missed: 0,
        slow: 0,
      },
    };
  }
  const { facts } = prepareHistory(data);
  const reading = (name: string) =>
    facts.find((f) => f.metric === name)?.reading;
  assert.doesNotMatch(JSON.stringify(facts), /private text|950|mouse|fixture/);
  assert.equal(facts.find((f) => f.metric === "training")?.through, day(1));
  assert.equal(reading("training")?.value, 37);
  assert.equal(reading("reaction")?.avg, 230);
  assert.equal(reading("reaction")?.n, 6);
  assert.equal(reading("mood")?.value, 3);
});

test("next-day comparisons omit sparse, missing and single-day-sensitive outcomes", () => {
  const data = sampleInput();
  for (let i = 20; i > 0; i--) {
    if (i % 2 === 0) data.workouts.unshift(exampleWorkout(day(i)));
    const date = day(i - 1);
    if (i !== 4)
      data.workRatings[date] = { ...entry(date), score: i % 2 === 0 ? 5 : 3 };
  }
  const paired = () =>
    comparison(prepareHistory(data), "Hevy workouts", "Focus at work", 1);
  assert.match(
    paired()?.detail ?? "",
    /5\/5 avg \(9 days\).*3\/5 \(10 days\).*71 unpaired/,
  );
  for (const rating of Object.values(data.workRatings)) rating.score = 3;
  data.workRatings[day(1)].score = 5;
  assert.equal(paired(), undefined);
  data.synced = `${day(18)}T15:00Z`;
  assert.equal(paired(), undefined);
});

test("a stale export does not label later unobserved dates as workout-free", () => {
  const data = sampleInput();
  data.connected = false;
  data.workouts = [exampleWorkout(day(5))];
  const latest = prepareHistory(data);
  assert.match(latest.facts[0].detail, /5 days ago/);
  assert.equal(
    latest.catalog.series.find((s) => s[2] === "Hevy workouts")?.[6],
    5,
  );
  data.workouts = [exampleWorkout(day(9))];
  assert.deepEqual(prepareHistory(data).facts, []);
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
        recorded: `${day(i)}T10:00Z`,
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
  input.journal[today] = { ...entry(today), entry: { mood: 4 } };
  const { facts } = prepareHistory(input);
  const valid = {
    headline: "Your starting point",
    insight: "You logged how you felt today.",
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
    await assert.rejects(interpret(facts, emptyContext));
    process.env.OPENAI_API_KEY = "test";
    await assert.rejects(interpret([], emptyContext));
    await assert.rejects(interpret(Array(25).fill(facts[0]), emptyContext));
    await assert.rejects(
      interpret([{ ...facts[0], detail: "x".repeat(14001) }], emptyContext),
    );
    assert.equal(calls, 0);
    for (const bad of [
      { ...body, status: "incomplete" },
      { ...body, model: `${model}-mini` },
      { ...body, output: [] },
      {
        ...body,
        output: [{ type: "message", content: [{ type: "refusal" }] }],
      },
      ...[
        { evidence: [-1] },
        { evidence: [3] },
        { evidence: [] },
        { insight: "" },
        { watch: "Unexpected field" },
        { insight: "Your mood rating was 3/5." },
        { headline: "Your sleep improved" },
        { insight: "Change your medication." },
        { insight: "Read https://example.org" },
        { insight: "Try this <script>" },
      ].map((change) => ({
        ...body,
        output: [message({ ...valid, ...change })],
      })),
    ]) {
      response = bad;
      await assert.rejects(interpret(facts, emptyContext));
    }
    response = { ...body, model: `${model}-2026-12-10` };
    assert.deepEqual(await interpret(facts, emptyContext), {
      ...valid,
      evidence: facts,
    });
  } finally {
    globalThis.fetch = original;
    if (before == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = before;
  }
});

test("alertness is paired with its own reaction check and excludes other devices", () => {
  const data = sampleInput();
  for (let i = 22; i >= 0; i--) {
    const date = day(i);
    data.focus[date] = {
      matching: {
        ...entry(date),
        recorded: `${date}T17:35Z`,
        input: "touch",
        matches: 41,
        errors: 0,
        alertness: 2,
      },
      reaction: {
        ...entry(date),
        input: i > 14 ? "mouse" : "touch",
        alertness: i % 2 === 0 ? 5 : 2,
        reaction: i > 14 ? 880 : i % 2 === 0 ? 210 : 245,
        taps: 40,
        early: 0,
        missed: 0,
        slow: 0,
      },
    };
  }
  const result = comparison(
    prepareHistory(data),
    "Felt alertness",
    "Reaction time",
    0,
  );
  assert.match(
    result?.detail ?? "",
    /210 ms avg \(7 days\).*245 ms \(7 days\)/,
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
  for (let i = 0; i <= 90; i++) {
    ring[day(i)] = {
      sleep: i % 2 ? 399 : 462,
      hrv: i % 2 ? 55 : 76,
      rhr: 52,
      steps: i ? 7100 : 969696,
      stress: i ? 120 : 41111,
    };
    if (i > 0 && i % 2 === 0) data.workouts.push(exampleWorkout(day(i)));
    if (i > 0)
      data.journal[day(i)] = {
        ...entry(day(i)),
        entry: { mood: i % 2 ? 3 : 4 },
      };
  }
  ring[day(-1)] = { hrv: 5555 };
  delete ring[day(5)].hrv;
  const history = prepareHistory(data, ring);
  const { facts } = history;
  const find = (metric: string) =>
    facts.find((f) => f.metric === metric && !f.paired);
  const workouts = comparison(history, "Hevy workouts", "HRV", 1);
  assert.doesNotMatch(JSON.stringify(facts), /969696|41111|5555/);
  assert.equal(find("steps")?.through, day(1));
  assert.equal(find("stress")?.through, day(1));
  assert.match(find("hrv")?.detail ?? "", /^Today · 76 ms.*29 days/);
  assert.equal(workouts?.through, today);
  assert.match(
    workouts?.detail ?? "",
    /55 ms avg \(44 days\).*76 ms \(45 days\).*1 unpaired/,
  );
  const sleepMood = comparison(history, "Sleep duration", "Daily mood", 0);
  assert.ok(sleepMood?.oura);
  assert.equal(sleepMood.through, day(1));
  assert.match(sleepMood.detail, /4\/5 avg \(45 days\).*3\/5 \(45 days\)/);
  assert.ok(!prepareHistory(data).facts.some((f) => f.oura));
});

test("the writer accepts cited ring measurements and rejects claims with missing evidence", async () => {
  const before = process.env.OPENAI_API_KEY;
  const initial = globalThis.fetch;
  const data = sampleInput();
  data.journal[today] = { ...entry(today), entry: { mood: 4 } };
  const { facts } = prepareHistory(data, {
    [today]: { hrv: 57, readiness: 80 },
  });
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
                  evidence,
                }),
              },
            ],
          },
        ],
      });
    assert.equal(
      (await interpret(facts, emptyContext)).evidence[0].metric,
      "hrv",
    );
    line = "Your resting heart rate fell.";
    await assert.rejects(
      interpret(facts, emptyContext),
      /Unsupported wearable/,
    );
    line = "Your readiness rose.";
    await assert.rejects(
      interpret(facts, emptyContext),
      /Unsupported wearable/,
    );
    line = "Your HRV was low.";
    evidence = [0];
    await assert.rejects(
      interpret(facts, emptyContext),
      /Unsupported wearable/,
    );
    line = "Your sleep suggests an infection.";
    await assert.rejects(interpret(facts, emptyContext));
  } finally {
    globalThis.fetch = initial;
    if (before == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = before;
  }
});
