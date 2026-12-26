import assert from "node:assert/strict";
import test from "node:test";
import { days, shift } from "../lib/calendar";
import type { FocusCheck, WorkRating } from "../lib/focus";
import {
  buildModel,
  focusByInput,
  format,
  baseline,
  groupTrend,
} from "../lib/metrics";
import type { Dashboard } from "../lib/types";
const day = (i: number) => shift("2026-03-01", i);
const context = { alertness: 4, input: "touch" as const };
const scores = { reaction: 270, taps: 47, slow: 3, early: 1, missed: 3 };
const recorded = {
  ...context,
  recorded: "2026-03-01T13:00:00Z",
  revision: "b86954da-2daa-4bc9-b91f-7ca509dd3039",
};
const check = {
  reaction: { ...recorded, ...scores },
  matching: { ...recorded, matches: 51, errors: 2 },
} satisfies FocusCheck;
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

test("memory charts preserve zeros and skip old checks in averages and comparisons", () => {
  const data = dashboard();
  data.focus[day(0)] = check;
  data.focus[day(1)] = {
    ...check,
    memory: { ...recorded, span: 0, correct: 0 },
  };
  data.focus[day(2)] = {
    ...check,
    memory: { ...recorded, span: 6, correct: 4 },
  };
  data.focus[day(3)] = {
    ...check,
    memory: { ...recorded, span: 7, correct: 5 },
  };
  data.ring[day(0)] = { sleep: 510 };
  data.ring[day(1)] = { sleep: 360 };
  data.ring[day(2)] = { sleep: 480 };
  const model = buildModel(data, day(3));
  const { digitSpan, recallAccuracy } = model.metrics;
  assert.equal(format(digitSpan, digitSpan.values[day(0)]), "—");
  assert.equal(Object.hasOwn(recallAccuracy.values, day(0)), false);
  assert.equal(digitSpan.values[day(1)], 0);
  assert.equal(format(recallAccuracy, recallAccuracy.values[day(3)]), "62.5%");
  assert.deepEqual(baseline(recallAccuracy, day(3)), { avg: 25, n: 2 });
  assert.deepEqual(baseline(digitSpan, day(3)), { avg: 3, n: 2 });
});
test("focus trends preserve skipped days and exclude today from the prior 30 days", () => {
  const data = dashboard();
  data.focus = {
    [day(0)]: { ...check, reaction: { ...check.reaction, reaction: 800 } },
    [day(1)]: check,
    [day(31)]: {
      reaction: { ...check.reaction, reaction: 200 },
      matching: { ...check.matching, errors: 0 },
    },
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

test("archived scores use each test’s own input before grouping dates, with no conversion to clarity", () => {
  const data = dashboard();
  data.focus[day(1)] = check;
  data.focus[day(2)] = {
    ...check,
    reaction: { ...check.reaction, input: "mouse", reaction: 200 },
  };
  data.focus[day(3)] = {
    ...check,
    matching: { ...check.matching, input: "keyboard" },
  };
  const model = buildModel(data, day(3));
  const dates = days(day(1), day(3));
  const methods = focusByInput(model, model.metrics.reaction, dates);
  assert.deepEqual(
    methods.map((m) => m.input),
    ["touch", "mouse"],
  );
  assert.deepEqual(methods[0].metric.values, { [day(1)]: 270, [day(3)]: 270 });
  const week = groupTrend(dates, [methods[0].metric], "week");
  assert.deepEqual(Object.values(week.series[0].values), [270]);
  assert.deepEqual(
    focusByInput(model, model.metrics.matches, dates).map((m) => m.input),
    ["keyboard", "touch"],
  );
  assert.equal(
    focusByInput(model, model.metrics.reaction, dates.slice(0, 2))[0].input,
    "mouse",
  );
  assert.deepEqual(model.metrics.clarity.values, {});
});
