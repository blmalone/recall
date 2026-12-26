import assert from "node:assert/strict";
import test from "node:test";
import { days, shift } from "../lib/calendar";
import { buildModel, format, moodPattern } from "../lib/metrics";
import { exampleWorkout, sample } from "./fixtures";
import {
  hasDaily,
  journalCsv,
  journalSchema,
  journalStats,
  journalTimeline,
  screenHistory,
  screenScore,
  type Journal,
} from "../lib/journal";
import { parseWorkouts } from "../lib/hevy-file";
import { summarise } from "../lib/hevy";

const date = "2026-03-07";
const record = (entry: Journal[string]["entry"]) => ({
  revision: "test",
  recorded: date,
  entry,
});
const journal: Journal = {
  [date]: record({ pattern: "window", mood: 1, impact: 0, note: "=2*2" }),
  [shift(date, 1)]: record({ phq: [0, 0] }),
  [shift(date, 4)]: record({
    pattern: "wave",
    medication: "missed",
    impact: 4,
  }),
  [shift(date, 6)]: record({ pattern: "mixed" }),
  [shift(date, 7)]: record({ pattern: "steady" }),
  [shift(date, 10)]: record({ note: "Words only" }),
};
test("patterns are explicit, mixed days count once, and a PHQ-only entry cannot fill a daily gap", () => {
  assert.equal(hasDaily({ phq: [1, 0] }), false);
  assert.equal(hasDaily({ impact: 0 }), true);
  const period = days(date, shift(date, 27));
  assert.deepEqual(journalStats(journal, period), {
    counts: { window: 1, wave: 1, mixed: 1, steady: 1 },
    labeled: 4,
    daily: 5,
    ratedImpact: 2,
    affected: 1,
    changes: [shift(date, 4)],
    total: 28,
  });
  for (const length of [28, 90, 365, 500]) {
    const timeline = journalTimeline(journal, date, shift(date, length - 1));
    assert.equal(timeline.total, length);
    assert.equal(
      timeline.groups.reduce((n, g) => n + g.total, 0),
      length,
    );
    assert.equal(
      timeline.groups.reduce((n, g) => n + g.labeled, 0),
      4,
    );
    assert.equal(
      timeline.groups.reduce((n, g) => n + g.counts.mixed, 0),
      1,
    );
  }
  const exported = journalCsv(journal, date, shift(date, 12));
  assert.doesNotMatch(exported, /Words|=2/);
  assert.match(exported, /"0","0","0"/);
  assert.match(journalCsv(journal, date, shift(date, 12), true), /"'=2\*2"/);
});

test("the PHQ-2 requires two valid responses and uses calendar days across daylight saving", () => {
  for (const input of [
    {},
    { clarity: 0 },
    { clarity: 4 },
    { clarity: 1.5 },
    { clarity: "Normal" },
    { mood: 0 },
    { mood: 6 },
    { mood: 1.5 },
    { pattern: "good" },
    { impact: -1 },
    { note: "  " },
    { note: "a".repeat(281) },
    { symptoms: ["sleep", "sleep"] },
    { phq: [0] },
    { phq: [4, 0] },
    { phq: [2, 1, 1] },
    { phq: [0, 2.5] },
  ])
    assert.equal(journalSchema.safeParse(input).success, false);
  assert.equal(
    journalSchema.safeParse({ phq: [0, 0], impact: 0 }).success,
    true,
  );
  assert.equal(screenScore([3, 3]), 6);
  assert.equal(screenScore([0, 0]), 0);
  assert.equal(screenHistory(journal, date).due, true);
  assert.equal(screenHistory(journal, shift(date, 14)).due, false);
  assert.equal(screenHistory(journal, shift(date, 15)).due, true);
  const model = buildModel(
    {
      email: "test@example.org",
      settings: { zone: "America/New_York", weight: "kg" },
      secureSetup: true,
      workouts: [],
      ring: {},
      habits: [],
      sources: {},
      journal,
    },
    shift(date, 20),
  );
  assert.equal(model.metrics.mood.values[date], 1);
  assert.equal(model.metrics.impact.values[date], 0);
  assert.equal(model.metrics.phq2.values[shift(date, 1)], 0);
  assert.equal(model.metrics.mood.values[shift(date, 1)], undefined);
  assert.equal(format(model.metrics.mood, 1), "1/5");
});

const header =
  "title,start_time,end_time,description,exercise_title,exercise_notes,set_index,set_type,weight_lbs,reps,distance_miles,duration_seconds";
const set =
  'Day,"Mar 8, 2026, 1:20 PM","Mar 8, 2026, 2:10 PM",private detail,Bench press,private note,0,normal,100,10,,';
test("Hevy workout files interpret both English clocks, local dates and mixed units without notes", () => {
  const next = set.replace(",0,normal,100,10,,", ",1,normal,120,8,,");
  const rows = parseWorkouts(
    [
      header,
      set,
      next,
      set.replace("Bench press", "Walk").replace("100,10,,", ",,1,600"),
    ].join("\n"),
    "America/New_York",
  );
  assert.equal(rows.length, 1);
  assert.doesNotMatch(JSON.stringify(rows), /private/);
  const workout = summarise(rows[0]);
  assert.equal(workout.start, "2026-03-08T17:20:00.000Z");
  assert.equal(workout.sets, 3);
  assert.equal(workout.exercises, 2);
  assert.equal(workout.detail[1].sets[0].meters, 1609.344);
  assert.equal(workout.reps, 18);
  assert.equal(workout.minutes, 50);
  assert.ok(Math.abs(workout.volume - 1960 * 0.45359237) < 1e-6);
  const csv = [
    header.replace("weight_lbs", "weight_kg"),
    set
      .replace("Mar 8, 2026, 1:20 PM", "8 Mar 2026, 13:20")
      .replace("Mar 8, 2026, 2:10 PM", "8 Mar 2026, 14:10"),
  ].join("\n");
  const metric = parseWorkouts(csv, "America/New_York")[0];
  assert.equal(metric.id, workout.id);
  assert.equal(summarise(metric).volume, 1000);
  assert.throws(() =>
    parseWorkouts(csv.replace("13:20", "02:20"), "America/New_York"),
  );
  assert.throws(() =>
    parseWorkouts(csv.replace("100,10", "?x,10"), "America/New_York"),
  );
  assert.throws(() => parseWorkouts("foo,bar\n1,2", "UTC"));
});

test("mood uses the sleep ending on the rated date, ignores missing pairs and skips today", () => {
  const data = sample();
  const day = (n: number) => shift(date, n);
  data.journal = {};
  data.ring = {};
  for (let i = 0; i < 10; i++) {
    data.journal[day(i)] = record({ mood: i % 2 ? 4 : 2 });
    data.ring[day(i)] = { sleep: i % 2 ? 480.7 : 420.4 };
  }
  data.journal[day(10)] = record({ phq: [1, 0] });
  data.ring[day(10)] = { sleep: 120 };
  data.journal[day(11)] = record({ mood: 1 });
  data.journal[day(12)] = record({ mood: 5 });
  data.ring[day(12)] = { sleep: 290 };
  const model = buildModel(data, day(12));
  const sleep = moodPattern(model, days(date, day(12)), "sleep");
  assert.equal(sleep.threshold, 451);
  assert.equal(sleep.yes.n, 5);
  assert.equal(sleep.no.n, 5);
  assert.equal(sleep.total, 10);
  assert.equal(sleep.unknown, 1);
  assert.equal(sleep.missing, 1);
  assert.equal(sleep.difference, 2);
  const same = moodPattern(model, [day(0), day(2)], "sleep");
  assert.equal(same.no.n, 0);
  assert.equal(same.difference, undefined);
  assert.equal(
    moodPattern(model, [day(10), day(11)], "sleep").threshold,
    undefined,
  );
});

test("mood counts overlapping training logs once, skips unknown days and flags a fragile difference", () => {
  const data = sample();
  const day = (n: number) => shift(date, n);
  data.habits = [];
  data.workouts = [exampleWorkout(date)];
  data.ring = {};
  data.journal = {};
  for (let i = 0; i < 12; i++) {
    data.journal[day(i)] = record({ mood: i === 0 ? 5 : 3 });
    data.ring[day(i)] = {
      steps: 2000,
      nonWear: i === 10 ? 800 : 30,
      ringWorkouts: i < 5 ? 2 : undefined,
    };
  }
  const model = buildModel(data, day(11));
  const result = moodPattern(model, days(date, day(11)), "workoutDays");
  assert.equal(result.yes.n, 5);
  assert.equal(result.no.n, 5);
  assert.equal(result.unknown, 1);
  assert.equal(result.missing, 0);
  assert.equal(result.sensitive, true);
  assert.equal(result.yes.avg, 3.4);
  assert.equal(result.no.avg, 3);
  data.ring = {};
  const uncovered = moodPattern(
    buildModel(data, day(11)),
    days(date, day(11)),
    "workoutDays",
  );
  assert.equal(uncovered.yes.n, 1);
  assert.equal(uncovered.unknown, 10);
  assert.equal(uncovered.no.n, 0);
  assert.equal(uncovered.difference, undefined);
});

test("clarity is an optional, independent report with labelled CSV values and no implicit normal days", () => {
  const data = sample();
  const last = shift(date, 3);
  const journal: Journal = {
    [date]: record({ clarity: 1 }),
    [shift(date, 1)]: record({ mood: 4 }),
    [shift(date, 2)]: record({ mood: 1, clarity: 2 }),
    [last]: record({ clarity: 3 }),
  };
  for (const row of Object.values(journal))
    assert.equal(journalSchema.safeParse(row.entry).success, true);
  const model = buildModel({ ...data, journal }, last);
  const { clarity, mood } = model.metrics;
  assert.deepEqual(clarity.values, {
    [date]: 1,
    [shift(date, 2)]: 2,
    [last]: 3,
  });
  assert.equal(mood.values[date], undefined);
  assert.equal(format(clarity, 2.5), "2.5/3");
  const csv = journalCsv(journal, date, last).trim().split("\r\n");
  const col = csv[0].split(",").indexOf("mental_clarity");
  assert.deepEqual(
    csv.slice(1).map((line) => line.split(",")[col]),
    ['"Foggy"', '""', '"Normal"', '"Sharp"'],
  );
});
