import test from "node:test";
import assert from "node:assert/strict";
import { ringActivity, replaceActivities } from "../lib/activities";
import { history } from "../lib/oura";
import { buildModel, compare } from "../lib/metrics";
import { afterDay, shift, days } from "../lib/calendar";
import { sample } from "./fixtures";

const first = "2026-03-08";
const d = (n: number) => shift(first, n);
test("activity date cutoffs are exclusive and follow daylight saving in the selected zone", () => {
  assert.equal(
    afterDay(first, "America/New_York"),
    Date.parse("2026-03-09T04:00:00Z") / 1000,
  );
  assert.equal(
    afterDay("2026-11-01", "America/New_York"),
    Date.parse("2026-11-02T05:00:00Z") / 1000,
  );
  assert.equal(
    afterDay(first, "Asia/Kathmandu"),
    Date.parse("2026-03-08T18:15:00Z") / 1000,
  );
});
test("Oura preserves the local start and measures elapsed time through a clock change", () => {
  const a = ringActivity({
    day: first,
    start_datetime: first + "T01:30:00-05:00",
    end_datetime: first + "T03:15:00-04:00",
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
    source: "strava",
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
    start_datetime: first + "T11:00:00Z",
    end_datetime: first + "T11:30:00Z",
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
