import assert from "node:assert/strict";
import test from "node:test";
import { days, shift } from "../lib/calendar";
import {
  focusSchema,
  reactionSummary,
  slowRate,
  type FocusCheck,
} from "../lib/focus";
import {
  baseline,
  buildModel,
  compare,
  focusPattern,
  format,
} from "../lib/metrics";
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
const check: FocusCheck = { ...valid, recorded: "2026-03-01T13:00:00Z" };
function dashboard(): Dashboard & { focus: Record<string, FocusCheck> } {
  return {
    email: "test@example.org",
    settings: { weight: "kg", zone: "America/New_York" },
    secureSetup: true,
    ring: {},
    workouts: [],
    sources: {},
    habits: [],
    focus: {},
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
