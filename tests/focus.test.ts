import assert from "node:assert/strict";
import test from "node:test";
import { days, shift, fromNoon } from "../lib/calendar";
import {
  focusSchema,
  reactionSummary,
  slowRate,
  type FocusCheck,
  type WorkRating,
} from "../lib/focus";
import {
  baseline,
  buildModel,
  compare,
  focusPattern,
  format,
} from "../lib/metrics";
import { workPatterns } from "../lib/work-focus";
import type { Dashboard } from "../lib/types";

const day = (i: number) => shift("2026-03-01", i);
const valid = {
  alertness: 4,
  input: "touch" as const,
  reaction: 270,
  taps: 47,
  slow: 3,
  early: 1,
  missed: 3,
  matches: 51,
  errors: 2,
};
const check: FocusCheck = {
  ...valid,
  recorded: "2026-03-01T13:00:00Z",
  revision: "b86954da-2daa-4bc9-b91f-7ca509dd3039",
};
function dashboard(): Dashboard & {
  focus: Record<string, FocusCheck>;
  workRatings: Record<string, WorkRating>;
} {
  return {
    email: "test@example.org",
    settings: { weight: "kg", zone: "America/New_York" },
    secureSetup: true,
    ring: {},
    workouts: [],
    sources: {},
    habits: [],
    focus: {},
    workRatings: {},
  };
}

test("focus checks accept only bounded numeric summaries with no private extras", () => {
  assert.deepEqual(focusSchema.parse(valid), valid);
  for (const invalid of [
    { alertness: 0 },
    { alertness: 6 },
    { reaction: 99 },
    { reaction: 2001 },
    { input: "tablet" },
    { slow: 48 },
    { missed: 48 },
    { early: 48 },
    { taps: 19 },
    { matches: 2 },
    { matches: 23.5 },
    { matches: 900 },
    { errors: -1 },
    { raw: [112, 501] },
    { owner: "another" },
  ])
    assert.equal(
      focusSchema.safeParse({ ...valid, ...invalid }).success,
      false,
    );
});
test("reaction time uses the median, counts 500ms and misses, and excludes false starts", () => {
  const times = [...Array(9).fill(195), 200, 300, ...Array(8).fill(499), 500];
  assert.deepEqual(reactionSummary(times, 1, 3), {
    reaction: 250,
    taps: 20,
    slow: 1,
    missed: 1,
    early: 3,
  });
  assert.equal(reactionSummary([...times, 501], 0, 0)?.reaction, 300);
  assert.equal(reactionSummary(times.slice(1), 0, 0), undefined);
  assert.equal(reactionSummary(times, 21, 0), undefined);
  assert.equal(reactionSummary(times, 0, 21), undefined);
  assert.equal(slowRate(check), 12);
});
test("focus trends preserve skipped days and exclude today from the prior 30 days", () => {
  const data = dashboard();
  data.focus = {
    [day(0)]: { ...check, reaction: 800 },
    [day(1)]: check,
    [day(31)]: { ...check, reaction: 200, errors: 0 },
  };
  const model = buildModel(data, day(31));
  const { reaction, slowRate, errors, alertness } = model.metrics;
  assert.equal(model.first, day(0));
  assert.equal(model.latest, day(31));
  assert.equal(reaction.values[day(30)], undefined);
  assert.equal(errors.values[day(31)], 0);
  assert.equal(slowRate.values[day(31)], 12);
  assert.deepEqual(baseline(reaction, day(31)), { avg: 270, n: 1 });
  assert.equal(format(alertness, 4), "4/5");
  assert.equal(format(alertness, 1, true), "+1 pts");
});
test("focus pairs the same morning's sleep, skips missing readings and compares like input methods", () => {
  const data = dashboard();
  for (let i = 0; i <= 12; i++) {
    data.focus[day(i)] = { ...check, reaction: i % 2 ? 240 : 320 };
    data.ring[day(i)] = { sleep: i % 2 ? 480 : 420 };
  }
  data.focus[day(0)].reaction = 800;
  data.focus[day(1)].input = "mouse";
  delete data.ring[day(2)];
  const model = buildModel(data, day(12));
  const { sleep, reaction, alertness } = model.metrics;
  const dates = days(day(0), day(11));
  const result = focusPattern(model, dates, sleep, reaction);
  assert.equal(result.total, 10);
  assert.equal(result.missing, 1);
  assert.equal(result.unknown, 1);
  assert.equal(result.threshold, 450);
  assert.equal(result.difference, -80);
  assert.equal(result.yes.n, 5);
  assert.equal(result.no.n, 5);
  const ties = focusPattern(model, dates, alertness, reaction);
  assert.equal(ties.difference, undefined);
  assert.equal(ties.no.n, 0);
  const none = focusPattern(model, [], sleep, reaction);
  assert.equal(none.threshold, undefined);
  assert.equal(none.total, 0);
  const byWorkout = compare(
    { ...sleep, values: { [day(10)]: 1, [day(11)]: 0 } },
    reaction,
    dates,
    1,
    model.today,
  );
  assert.equal(byWorkout.yes.avg, 240);
  assert.equal(byWorkout.no.avg, 320);
});
test("the work prompt opens at local noon across daylight saving changes", () => {
  for (const [before, noon] of [
    ["2026-03-07T16:59:59Z", "2026-03-07T17:00:00Z"],
    ["2026-03-08T15:59:59Z", "2026-03-08T16:00:00Z"],
    ["2026-11-01T16:59:59Z", "2026-11-01T17:00:00Z"],
  ]) {
    assert.equal(fromNoon(before, "America/New_York"), false);
    assert.equal(fromNoon(noon, "America/New_York"), true);
  }
  assert.equal(fromNoon("2026-04-01T04:00:00Z", "America/New_York"), false);
  assert.equal(fromNoon("2026-04-01T03:59:59Z", "America/New_York"), true);
});

function workHistory(size: number) {
  const data = dashboard();
  for (let i = 0; i < size; i++) {
    const d = day(i);
    data.focus[d] = {
      ...check,
      recorded: d + "T13:30:00Z",
      missed: 0,
      slow: i % 2 ? 5 : 0,
    };
    data.workRatings[d] = {
      recorded: d + "T20:00:00Z",
      score: i % 2 ? 1 : 5,
      revision: check.revision,
    };
  }
  return data;
}

test("work compares the same morning and prior workout, skipping unknown days and later checks", () => {
  const data = workHistory(8);
  delete data.workRatings[day(1)];
  delete data.focus[day(0)];
  data.focus[day(2)].recorded = day(2) + "T17:00:00Z"; // exactly noon
  data.focus[day(3)].recorded = day(3) + "T21:00:00Z";
  data.focus[day(4)].input = "mouse";
  data.ring[day(0)] = { sleep: 460 };
  data.ring[day(1)] = { sleep: 500 };
  data.ring[day(5)] = { sleep: 400 };
  data.habits.push({
    name: "Workout",
    id: "synthetic",
    values: { [day(-1)]: 1, [day(0)]: 1, [day(2)]: 0 },
  });
  const model = buildModel(data, day(7));
  const { rows, total, test } = workPatterns(model, days(day(-1), day(7)));
  assert.equal(total, 7);
  assert.equal(test, undefined);
  assert.equal(rows.find((r) => r.id === "slowRate")?.total, 3);
  assert.equal(rows.find((r) => r.id === "slowRate")?.missing, 4);
  assert.equal(rows.find((r) => r.id === "sleep")?.threshold, 430);
  const trained = rows.find((r) => r.id === "workoutDays");
  assert.equal(trained?.yes.avg, 5);
  assert.equal(trained?.no.avg, 1);
  assert.equal(trained?.total, 2);
  assert.equal(workPatterns(model, [day(0)]).total, 0);
  assert.equal(workPatterns(model, [day(-1)]).average, 5);
  assert.equal(model.metrics.workFocus.values[day(1)], undefined);
});

test("rating estimates use earlier answers only and require ten later observations", () => {
  const data = workHistory(20);
  const run = (size: number) =>
    workPatterns(buildModel(data, day(19)), days(day(-1), day(size - 2)));
  assert.equal(run(19).test, undefined);
  const full = run(20);
  assert.equal(full.test?.n, 10);
  assert.equal(full.test?.ranked.length, 1); // unchanged metrics can't make two groups
  assert.equal(full.test?.ranked[0].id, "slowRate");
  assert.equal(full.test?.ranked[0].error, 0);
  assert.ok((full.test?.ordinary ?? 0) > 1.9);
  assert.equal(full.rows[0].difference, 4);
  data.workRatings[day(10)].score = 1;
  const changed = run(20);
  assert.equal(changed.rows[0].errors.get(day(10)), 4);
  assert.equal(changed.rows[0].errors.has(day(9)), false);
  data.workRatings[day(19)].score = 4;
  assert.equal(run(20).rows[0].errors.get(day(10)), 4);
});

test("error comparisons share the same dates, ignore missing days and allow a flat result", () => {
  const data = workHistory(42);
  for (let i = 0; i < 42; i++) {
    data.workRatings[day(i)].score = 3;
    if (i >= 20) data.ring[day(i)] = { sleep: i % 2 ? 390 : 490 };
  }
  const run = () =>
    workPatterns(buildModel(data, day(41)), days(day(-1), day(40)));
  const report = run().test;
  assert.equal(report?.n, 12);
  assert.equal(report?.ordinary, 0);
  assert.deepEqual(
    report?.ranked.map((r) => r.error),
    [0, 0],
  );
  for (let i = 30; i < 36; i++) delete data.focus[day(i)];
  // Each signal separately has 10 estimates, but they share only six dates.
  assert.equal(run().test, undefined);
});
