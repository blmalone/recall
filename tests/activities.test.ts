import test from "node:test";
import assert from "node:assert/strict";
import {
  activityMeasures,
  ringActivity,
  replaceActivities,
} from "../lib/activities";
import { history } from "../lib/oura";
import { updateOuraView } from "../lib/ring";
import type { OuraView } from "../lib/types";
import {
  buildModel,
  compare,
  format,
  groupTrend,
  trainingTotal,
} from "../lib/metrics";
import { shift, days } from "../lib/calendar";
import { exampleWorkout, sample } from "./fixtures";

const first = "2026-03-08";
const d = (n: number) => shift(first, n);
test("Oura preserves the local start and measures elapsed time through a clock change", () => {
  const a = ringActivity({
    day: first,
    start_datetime: `${first}T01:30:00-05:00`,
    end_datetime: `${first}T03:15:00-04:00`,
    activity: "running",
    intensity: "hard",
    source: "live_third_party_heart_rate",
    label: "private note",
    calories: 0,
    distance: 0,
  });
  assert.deepEqual(a, {
    day: first,
    time: "01:30",
    elapsed: 2700,
    source: "External heart rate",
    sport: "Running",
    effort: "hard",
    meters: 0,
    kcal: 0,
  });
  const unknown = ringActivity({
    day: first,
    activity: "",
    label: "private",
    intensity: "private",
    source: "unknown_provider",
    calories: null,
    distance: undefined,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(unknown)), {
    day: first,
    sport: "Activity",
  });
});

test("Oura discards a partial collection, and successful refresh replaces only the dates read", async (t) => {
  let fail = true;
  const row = {
    day: first,
    id: "one",
    start_datetime: `${first}T11:00:00Z`,
    end_datetime: `${first}T11:30:00Z`,
    activity: "walking",
  };
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    if (url.searchParams.has("next_token"))
      return fail
        ? new Response(null, { status: 403 })
        : Response.json({ data: [row], next_token: null });
    return Response.json({ data: [row], next_token: "two" });
  });
  const prior = [
    { day: d(-1), sport: "Running" },
    { day: first, sport: "Swimming" },
  ];
  const unavailable = await history("test", first, first, ["workout"]);
  assert.deepEqual(unavailable.unavailable, ["Workouts"]);
  assert.deepEqual(unavailable.ring, {});
  assert.equal(
    replaceActivities(prior, unavailable.activities, first, first),
    prior,
  );
  fail = false;
  const success = await history("test", first, first, ["workout"]);
  assert.equal(success.ring[first].ringWorkouts, 1);
  assert.equal(success.activities?.length, 1);
  const result = replaceActivities(prior, success.activities, first, first);
  assert.deepEqual(
    result?.map((a) => a.sport),
    ["Walking", "Running"],
  );
  assert.deepEqual(replaceActivities(result, [], first, first), [prior[0]]);
});

test("partial Oura refresh keeps failed readings but honors corrections and deletions", () => {
  const previous: OuraView = {
    revision: "one",
    from: first,
    full: true,
    synced: `${first}T12:00:00Z`,
    activities: [{ day: first, sport: "Walking" }],
    ring: { [first]: { stress: 30, steps: 500, ringWorkouts: 1, hrv: 50 } },
  };
  const refresh = {
    ...previous,
    synced: `${first}T14:00:00Z`,
    loaded: ["Sleep periods", "Activity", "Workouts"],
    unavailable: ["Stress"],
    ring: { [first]: { steps: 900 } },
    activities: [],
  };
  const view = updateOuraView(previous, refresh, "UTC", false);
  assert.deepEqual(view.ring, { [first]: { steps: 900, stress: 30 } });
  assert.deepEqual(view.activities, []);
  assert.deepEqual(view.unavailable, ["Stress"]);
  assert.equal(previous.ring[first].hrv, 50);

  const recovered = {
    ...refresh,
    unavailable: [],
    loaded: [...refresh.loaded, "Stress"],
  };
  assert.deepEqual(
    updateOuraView(view, recovered, "UTC", false).ring,
    refresh.ring,
  );
  const reconnected = { ...refresh, revision: "two" };
  assert.deepEqual(
    updateOuraView(previous, reconnected, "UTC", true),
    reconnected,
  );
});

test("a recent Oura refresh keeps earlier weeks and in-progress heart rate history", () => {
  const previous: OuraView = {
    revision: "ring",
    from: d(-60),
    full: true,
    synced: `${first}T12:00:00Z`,
    ring: {
      [d(-30)]: { steps: 100 },
      [first]: { steps: 400, ringWorkouts: 1 },
    },
    activities: [{ day: first, sport: "Walking" }],
    pulse: "loading",
    pulseTo: d(-7),
    pulseFrom: d(-30),
  };
  const next: OuraView = {
    revision: previous.revision,
    from: d(-6),
    full: false,
    synced: `${first}T15:00:00Z`,
    ring: { [first]: { steps: 750, dailyHeart: 65 } },
    loaded: ["Activity"],
    unavailable: ["Workouts"],
    pulse: "ready",
    trace: { day: first, points: [[123, 65]] },
  };
  const view = updateOuraView(previous, next, "UTC", true);
  assert.deepEqual(view.ring, {
    [d(-30)]: { steps: 100 },
    [first]: { steps: 750, ringWorkouts: 1, dailyHeart: 65 },
  });
  assert.deepEqual(view.activities, previous.activities);
  assert.deepEqual(view.trace, next.trace);
  assert.equal(view.pulse, "loading");
  assert.equal(view.pulseTo, previous.pulseTo);
  assert.equal(view.pulseFrom, previous.pulseFrom);
  assert.equal(view.from, previous.from);
  assert.equal(view.full, true);
});

test("activity insights count one outcome per day, skipping missing details, non-wear and incomplete days", () => {
  const data = sample();
  data.workouts = [];
  data.habits = [];
  data.ring = Object.fromEntries(
    days(d(-1), d(6)).map((day) => [
      day,
      { nonWear: 10, steps: 2000, hrv: 50 },
    ]),
  );
  data.ring[first].ringWorkouts = 2;
  data.ring[d(1)].hrv = 65;
  data.ring[d(2)].nonWear = 750;
  data.ring[d(3)].ringWorkouts = 1; // a daily total without details
  data.ring[d(4)].ringWorkouts = 1;
  data.ring[d(5)].ringWorkouts = 1;
  const status = data.sources.oura;
  assert.ok(status);
  status.loaded = ["Workouts"];
  status.activities = [
    { day: first, sport: "Running" },
    { day: first, sport: "Running" },
    { day: d(4), sport: "Walking" },
    { day: d(5), sport: "Activity" },
  ];
  const m = buildModel(data, d(6));
  const running = m.metrics["activity:Running"];
  assert.deepEqual(running.values, { [first]: 2, [d(1)]: 0, [d(4)]: 0 });
  assert.ok(m.exposures.includes(running));
  assert.equal(m.metrics["activity:Activity"], undefined);
  const result = compare(running, m.metrics.hrv, days(d(-1), d(5)), 1, d(6));
  assert.equal(result.yes.n, 1);
  assert.equal(result.no.n, 2);
  assert.equal(result.difference, 15);
  assert.equal(result.unknown, 4);
  status.loaded = [];
  status.unavailable = ["Workouts"];
  assert.deepEqual(buildModel(data, d(6)).metrics["activity:Running"].values, {
    [first]: 2,
  });
});

test("weekly training groups by sport, adds multiple runs and averages HRV independently", () => {
  const data = sample();
  data.workouts = [];
  const status = data.sources.oura;
  assert.ok(status);
  status.loaded = ["Workouts"];
  status.activities = [
    { day: first, sport: "Running", elapsed: 1800, meters: 5000 },
    { day: d(1), sport: "Walking", elapsed: 900, meters: 1500 },
    { day: d(1), sport: "Running", elapsed: 2100, meters: 5600 },
    { day: d(1), sport: "Running", elapsed: 600 },
    { day: d(3), sport: "Running", elapsed: 900, meters: 2400 },
    { day: d(8), sport: "Running" },
  ];
  const covered = { steps: 5000, nonWear: 20 };
  data.ring = {
    [first]: { ...covered, ringWorkouts: 1, hrv: 46 },
    [d(1)]: { ...covered, ringWorkouts: 3, hrv: 50 },
    [d(2)]: { ...covered, hrv: 60 },
    [d(3)]: { ...covered, ringWorkouts: 1 },
    [d(4)]: { nonWear: 900, steps: 2 },
    [d(8)]: { ...covered, ringWorkouts: 1 },
    [d(9)]: covered,
  };
  const model = buildModel(data, d(10));
  const runs = model.metrics["activity:Running"];
  const choices = activityMeasures(runs, status.activities, "kg");
  assert.deepEqual(
    choices.map((c) => c.label),
    ["Sessions", "Time", "Distance"],
  );
  const [sessions, minutes, km] = choices.map((c) => c.metric);
  assert.equal(km.values[d(1)], 5.6);
  assert.equal(km.values[d(2)], 0);
  assert.equal(km.values[d(4)], undefined);
  assert.equal(km.values[d(8)], undefined);
  assert.equal(sessions.values[d(1)], 2);
  const dates = days(first, d(9));
  const plot = groupTrend(
    dates,
    [sessions, minutes, km, model.metrics.hrv],
    "week",
  );
  assert.deepEqual(plot.dates, [first, d(1), d(8)]);
  assert.ok(plot.periods[first].partial);
  assert.ok(plot.periods[d(8)].partial);
  assert.deepEqual(plot.periods[d(1)], { counts: [3, 3, 3, 2], end: d(7) });
  assert.deepEqual(
    plot.series.map((m) => m.values[d(1)]),
    [3, 60, 8, 55],
  );
  assert.deepEqual(plot.series[2].omitted, { [d(1)]: 1, [d(8)]: 1 });
  assert.equal(plot.series[2].values[d(8)], undefined);
  assert.equal(plot.series[0].values[d(8)], 1);
  assert.deepEqual(trainingTotal(km, dates), { value: 13, n: 5, omitted: 2 });
  assert.equal(trainingTotal(km, [d(9)]).value, 0);
  assert.equal(groupTrend(dates, [km], "month").series[0].values[first], 13);
  const miles = activityMeasures(runs, status.activities, "lb")[2].metric;
  assert.equal(miles.unit, "mi");
  assert.equal(miles.values[first], 5000 / 1609.344);
  assert.equal(activityMeasures(runs, [], "kg").length, 1);
  assert.equal(
    activityMeasures(model.metrics.hrv, status.activities, "kg").length,
    1,
  );
});

test("Hevy totals do not double count Oura and stay inside the selected dates", () => {
  const data = sample();
  data.ring = { [d(2)]: { ringWorkouts: 1 } };
  data.workouts = [
    exampleWorkout(d(4)),
    exampleWorkout(d(2)),
    exampleWorkout(d(1)),
  ];
  data.sources.hevy = {
    synced: `${d(5)}T13:00:00Z`,
    connected: true,
    revision: "test",
  };
  const { workouts, sets, reps, volume, training, ringWorkouts } = buildModel(
    data,
    d(5),
  ).metrics;
  const plot = groupTrend(
    days(d(2), d(4)),
    [workouts, sets, reps, volume, training, ringWorkouts],
    "week",
  );
  assert.deepEqual(
    plot.series.map((m) => m.values[d(2)]),
    [2, 4, 32, 1440, 110, 1],
  );
  assert.equal(format(training, 110), "1h 50m");
});

test("workout totals use the same units as individual activities and flag omitted measurements", () => {
  const data = sample();
  data.workouts = [];
  data.settings.weight = "lb";
  data.ring = {
    [first]: {
      ringWorkouts: 2,
      workoutDistance: 1.609344,
      workoutMinutes: 30,
      workoutCalories: 260,
    },
    [d(1)]: { steps: 2000, nonWear: 5 },
    [d(2)]: { ringWorkouts: 1 },
  };
  const status = data.sources.oura;
  assert.ok(status);
  status.activities = [
    {
      day: first,
      sport: "Walking",
      meters: 1609.344,
      elapsed: 1200,
      kcal: 130,
    },
    { day: first, sport: "Walking", elapsed: 600, kcal: 130 },
  ];
  const { workoutDistance, workoutMinutes, workoutCalories } = buildModel(
    data,
    d(3),
  ).metrics;
  assert.equal(format(workoutDistance, workoutDistance.values[first]), "1 mi");
  assert.deepEqual(workoutDistance.omitted, { [first]: 1, [d(2)]: 1 });
  assert.equal(workoutDistance.values[d(1)], 0);
  assert.equal(workoutDistance.values[d(2)], undefined);
  assert.equal(trainingTotal(workoutDistance, [d(1), d(2)]).value, undefined);
  assert.equal(trainingTotal(workoutMinutes, days(first, d(2))).value, 30);
  assert.equal(trainingTotal(workoutCalories, days(first, d(2))).value, 260);
  assert.equal(data.ring[first].workoutDistance, 1.609344);
});
