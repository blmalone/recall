import test from "node:test";
import assert from "node:assert/strict";
import { days, shift } from "../lib/calendar";
import {
  buildModel,
  compare,
  trainingPatterns,
  groupTrend,
  format,
} from "../lib/metrics";
import {
  exerciseHistory,
  exerciseKey,
  progression,
  strengthDay,
  trainingDays,
  workingSets,
} from "../lib/training";
import { convertKg, type Dashboard, type Workout } from "../lib/types";
import { exampleWorkout } from "./fixtures";

const first = "2026-03-01";
const date = (offset: number) => shift(first, offset);
function lift(day: number, name: string, kg = 50, reps = 8): Workout {
  return {
    ...exampleWorkout(date(day)),
    lifts: workingSets([{ name, sets: [{ type: "normal", kg, reps }] }]),
  };
}
function empty(): Dashboard {
  return {
    email: "test@example.org",
    secureSetup: true,
    settings: { zone: "America/New_York", weight: "kg" },
    sources: {},
    ring: {},
    workouts: [],
    habits: [],
  };
}

test("a lift’s top set is a real set, separate from total reps and warm-ups", () => {
  const result = workingSets([
    {
      name: "Bench  press",
      sets: [
        { type: "warmup", kg: 100, reps: 12 },
        { type: "normal", kg: 50, reps: 15 },
        { type: "normal", kg: 90, reps: 2 },
      ],
    },
    {
      name: " BENCH PRESS ",
      sets: [
        { type: "normal", kg: 90, reps: 4 },
        { type: "failure", kg: 100, reps: 0 },
      ],
    },
    {
      name: "Bench press (Dumbbell)",
      sets: [{ type: "normal", kg: 35, reps: 8 }],
    },
    { name: "Treadmill", sets: [{ type: "normal", seconds: 900 }] },
    {
      name: "Pull Up",
      sets: [
        { type: "normal", reps: 12 },
        { type: "normal", reps: 8 },
      ],
    },
    {
      name: "Pull Up (Assisted)",
      sets: [
        { type: "normal", kg: 40, reps: 10 },
        { type: "normal", kg: 15, reps: 6 },
      ],
    },
  ]);
  assert.equal(result.length, 4);
  assert.deepEqual(result[0], {
    name: "BENCH PRESS",
    kg: 90,
    reps: 4,
    totalReps: 21,
  });
  assert.equal(result[1].kg, 35);
  assert.deepEqual(result[2], {
    name: "Pull Up",
    kg: 0,
    reps: 12,
    totalReps: 20,
  });
  assert.deepEqual(result[3], {
    name: "Pull Up (Assisted)",
    kg: 15,
    reps: 6,
    totalReps: 16,
    assisted: true,
  });
  assert.equal(exerciseKey(" BENCH    press "), "bench press");
  assert.equal(Math.round(convertKg(result[0].kg, "lb")), 198);
});

test("progress respects the selected date, orders same-day sessions, and counts the last 28 days inclusively", () => {
  const atNight = {
    ...lift(28, "Squat", 65, 9),
    start: `${date(28)}T23:00:00Z`,
    id: "evening",
  };
  const { history } = exerciseHistory(
    {
      [date(28)]: [lift(28, "squat", 70, 4), atNight],
      [date(0)]: [lift(0, "Squat", 75, 3)],
      [date(1)]: [lift(1, "Squat", 40, 12)],
      [date(29)]: [lift(29, "Squat", 100, 20)],
    },
    date(28),
  );
  const entries = history.get("squat");
  assert.ok(entries);
  assert.deepEqual(
    entries.map((e) => e.kg),
    [65, 70, 40, 75],
  );
  const result = progression(entries, date(28));
  assert.equal(result.count, 3);
  assert.equal(result.best.kg, 75);
  assert.equal(result.mostReps.totalReps, 12);
  assert.deepEqual(
    result.daily.map((e) => e.kg),
    [75, 40, 70],
  );
});

test("training days reconcile overlapping sources, preserve explicit skips and never interpret silence as rest", () => {
  const data = empty();
  data.sources.oura = {
    connected: true,
    revision: "test",
    synced: null,
    from: first,
    loaded: ["Workouts"],
  };
  data.sources.hevy = {
    connected: true,
    revision: "test",
    synced: `${date(10)}T12:00:00Z`,
  };
  data.workouts = [
    lift(0, "Squat"),
    { ...lift(0, "Leg Press"), id: "other" },
    { ...lift(1, "Bench press"), start: `${date(2)}T03:00:00Z` },
  ];
  data.ring = {
    [date(0)]: { ringWorkouts: 2 },
    [date(1)]: { steps: 1200, nonWear: 60 },
    [date(2)]: { steps: 5000, nonWear: 0 },
    [date(3)]: { steps: 100, nonWear: 720 },
    [date(4)]: { steps: 40 },
    [date(7)]: { ringWorkouts: 1 },
    [date(10)]: { steps: 500, nonWear: 0 },
  };
  data.habits = [
    {
      id: "a",
      name: " WorkOut ",
      values: {
        [date(0)]: 2,
        [date(4)]: 0,
        [date(5)]: 1,
        [date(6)]: 1,
        [date(7)]: 0,
        [date(10)]: 0,
      },
      skipped: [date(5)],
    },
    { id: "b", name: "No workout", values: { [date(3)]: 1 } },
    { id: "c", name: "Exercise", values: { [date(5)]: 1 }, inverse: true },
    {
      id: "d",
      name: "Exercise",
      values: { [date(8)]: 1, [date(9)]: 1 },
      start: date(9),
      end: date(9),
    },
    { id: "e", name: "Read", values: { [date(5)]: 1 } },
  ];
  const model = buildModel(data, date(10));
  assert.equal(model.metrics.workouts.values[date(0)], 2);
  assert.equal(model.metrics.ringWorkouts.values[date(0)], 2);
  assert.deepEqual(model.metrics.workoutDays.values, {
    [date(0)]: 1,
    [date(1)]: 1,
    [date(2)]: 0,
    [date(4)]: 0,
    [date(6)]: 1,
    [date(7)]: 1,
    [date(9)]: 1,
  });
  data.sources.oura.unavailable = ["Workouts"];
  assert.equal(
    trainingDays(data, model.sessions, date(10)).trained[date(2)],
    undefined,
  );
  const noRing = empty();
  noRing.workouts = [lift(0, "Squat")];
  noRing.sources.hevy = data.sources.hevy;
  assert.deepEqual(buildModel(noRing, date(10)).metrics.workoutDays.values, {
    [first]: 1,
  });
});

test("strength days use working exercises across all sessions and exclude mixed or ambiguous dates", () => {
  assert.equal(
    strengthDay([
      lift(0, "Bulgarian Split Squat"),
      lift(0, "Leg Curl (Machine)"),
    ]),
    1,
  );
  assert.equal(
    strengthDay([
      lift(0, "Lat Pulldown (Cable)"),
      lift(0, "Incline Bench Press"),
    ]),
    0,
  );
  assert.equal(
    strengthDay([lift(0, "Bench Press"), lift(0, "Leg Extension")]),
    undefined,
  );
  assert.equal(strengthDay([lift(0, "Plank")]), undefined);
  assert.equal(
    strengthDay([{ ...lift(0, "Leg press"), title: "Upper body" }]),
    1,
  );
  assert.equal(strengthDay([exampleWorkout(first)]), undefined);
});

test("highlights use the following morning, count only paired days and describe variation without cherry picking", () => {
  const data = empty();
  for (let i = 0; i < 20; i++) {
    if (i % 2 === 0)
      data.workouts.push(lift(i, i % 4 === 0 ? "Squat" : "Bench press"));
    data.ring[date(i)] = {
      steps: 4000,
      nonWear: 20,
      ...(i === 0 && { ringWorkouts: 1 }),
    };
  }
  for (let i = 0; i < 20; i++) {
    data.ring[date(i + 1)] ??= {};
    const next = data.ring[date(i + 1)];
    next.sleep = i % 2 === 0 ? 450 : 430;
    next.hrv = (i % 4 === 0 ? 70 : 60) + Math.floor(i / 4);
  }
  const today = date(20);
  const model = buildModel(data, today);
  const range = days(first, today);
  const [sleep, hrv] = trainingPatterns(model, range);
  assert.equal(sleep.exposure.id, "workoutDays");
  assert.equal(sleep.difference, 20);
  assert.equal(sleep.yes.n, 10);
  assert.equal(sleep.no.n, 10);
  assert.equal(hrv.exposure.id, "strengthSplit");
  assert.equal(hrv.difference, 10);
  assert.equal(hrv.yes.n, 5);
  assert.equal(hrv.no.n, 5);
  assert.deepEqual(hrv.yes.middle, [71, 73]);
  assert.deepEqual(hrv.no.middle, [61, 63]);
  assert.equal(hrv.overlap, false);
  assert.equal(trainingPatterns(model, days(date(15), today)).length, 0);
  delete data.ring[date(1)].hrv;
  const incomplete = buildModel(data, today);
  const small = trainingPatterns(incomplete, range)[1];
  assert.equal(small.yes.n, 4);
  assert.equal(small.overlap, undefined);
  const result = compare(small.exposure, small.outcome, range, 1, today);
  assert.equal(result.missing, 1);
  assert.equal(result.unknown, 10);
  assert.equal(result.total, 9);
});

test("workout trends distinguish gaps from zero and count only observed dates in grouped percentages", () => {
  const data = empty();
  data.habits = [
    {
      id: "run",
      name: "Exercise",
      values: { [date(1)]: 1, [date(2)]: 0, [date(4)]: 1 },
    },
  ];
  const range = days(date(1), date(7));
  const metric = buildModel(data, date(8)).metrics.workoutDays;
  assert.equal(format(metric, metric.values[date(1)]), "Logged");
  assert.equal(format(metric, metric.values[date(2)]), "No log");
  assert.equal(format(metric, metric.values[date(3)]), "Unknown");
  const { series, periods } = groupTrend(range, [metric], "week");
  assert.equal(periods[date(1)].counts[0], 3);
  assert.equal(format(series[0], series[0].values[date(1)]), "66.7%");
  assert.equal(metric.values[date(1)], 1);
});

test("comparisons flag differences that hinge on one day in either group", () => {
  const data = empty();
  data.habits = [{ id: "h", name: "Workout", values: {} }];
  const range = days(date(0), date(9));
  for (const [i, day] of range.entries()) {
    data.habits[0].values[day] = Number(i < 5);
    data.ring[date(i + 1)] = { hrv: i === 0 ? 110 : i < 5 ? 45 : 50 };
  }
  const unstable = trainingPatterns(buildModel(data, date(10)), range)[0];
  assert.equal(unstable.difference, 8);
  assert.equal(unstable.sensitive, true);
  for (const d of range)
    data.habits[0].values[d] = 1 - data.habits[0].values[d];
  const reversed = trainingPatterns(buildModel(data, date(10)), range)[0];
  assert.equal(reversed.difference, -8);
  assert.equal(reversed.sensitive, true);
  data.ring[date(1)].hrv = 45;
  const stable = trainingPatterns(buildModel(data, date(10)), range)[0];
  assert.equal(stable.difference, 5);
  assert.ok(!stable.sensitive);
});
