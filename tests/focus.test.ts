import assert from "node:assert/strict";
import test from "node:test";
import { days, shift, fromNoon } from "../lib/calendar";
import {
  focusSchema,
  initialMemory,
  memoryDigits,
  memoryRounds,
  reactionSummary,
  scoreMemory,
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
const context = { alertness: 4, input: "touch" as const };
const scores = { reaction: 270, taps: 47, slow: 3, early: 1, missed: 3 };
const valid = { test: "reaction", ...context, ...scores };
const recorded = {
  ...context,
  recorded: "2026-03-01T13:00:00Z",
  revision: "b86954da-2daa-4bc9-b91f-7ca509dd3039",
};
const check = {
  reaction: { ...recorded, ...scores },
  matching: { ...recorded, matches: 51, errors: 2 },
} satisfies FocusCheck;
function savedResult<T>(entry: T | undefined): T {
  assert.ok(entry);
  return entry;
}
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
  const matching = { test: "matching", ...context, matches: 51, errors: 2 };
  assert.deepEqual(focusSchema.parse(matching), matching);
  for (const bad of [
    { matches: 2 },
    { matches: 23.5 },
    { matches: 900 },
    { errors: -1 },
    { slow: 1 },
    { test: "invalid" },
    { input: null },
    { errors: undefined },
    { alertness: 0 },
  ]) {
    assert.equal(focusSchema.safeParse({ ...matching, ...bad }).success, false);
  }
  assert.equal(
    focusSchema.safeParse({ test: "memory", ...context, span: 0, correct: 0 })
      .success,
    true,
  );
  assert.equal(
    focusSchema.safeParse({
      test: "memory",
      ...context,
      span: 0,
      correct: 0,
      matches: 0,
    }).success,
    false,
  );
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
  assert.equal(slowRate(check.reaction), 12);
});
test("backward recall preserves zeroes, avoids simple runs and only scores exact reversals", () => {
  for (let length = 2; length <= 9; length++) {
    const digits = memoryDigits(length);
    assert.match(digits, /^[0-9]+$/);
    assert.equal(digits.length, length);
    assert.equal(new Set(digits).size, length);
    for (let i = 2; i < length; i++)
      assert.notEqual(+digits[i] + +digits[i - 2], 2 * +digits[i - 1]);
  }
  assert.throws(() => memoryDigits(10));
  assert.throws(() => memoryDigits(3.1));
  for (const answer of ["4031", "013", "130", "1304 "]) {
    const miss = scoreMemory(initialMemory, "4031", answer);
    assert.equal(miss.correct, 0);
    assert.equal(miss.span, 0);
    assert.equal(miss.length, 4);
  }
  const first = scoreMemory(initialMemory, "4031", "1304");
  assert.deepEqual(first, {
    length: 5,
    completed: 1,
    missedLast: false,
    correct: 1,
    span: 4,
  });
  const second = scoreMemory(first, "46190", "09164");
  assert.equal(second.length, 6);
  assert.equal(second.span, 5);
  const miss = scoreMemory(second, "450316", "");
  assert.equal(miss.length, 6);
  assert.equal(scoreMemory(miss, "186340", "").length, 5);
  const recovered = scoreMemory(miss, "186340", "043681");
  assert.equal(recovered.missedLast, false);
  assert.equal(scoreMemory(recovered, "8492370", "").length, 7);
});
test("all eight-round paths have bounded summaries and never store answers", () => {
  assert.equal(memoryRounds, 8);
  const possible = new Set<string>();
  for (let path = 0; path < 2 ** memoryRounds; path++) {
    let run = initialMemory;
    for (let i = 0; i < memoryRounds; i++) {
      assert.ok(run.length >= 2 && run.length <= 9);
      const digits = "516429037".slice(0, run.length);
      run = scoreMemory(
        run,
        digits,
        path & (1 << i) ? digits.split("").reverse().join("") : "",
      );
    }
    const { span, correct } = run;
    possible.add([span, correct].join("/"));
    assert.equal(run.completed, memoryRounds);
    assert.equal(correct, path.toString(2).split("1").length - 1);
    assert.equal(
      focusSchema.safeParse({ ...context, test: "memory", span, correct })
        .success,
      true,
    );
  }
  for (let span = 0; span <= 9; span++) {
    for (let correct = 0; correct <= memoryRounds; correct++) {
      assert.equal(
        focusSchema.safeParse({ ...context, test: "memory", span, correct })
          .success,
        possible.has([span, correct].join("/")),
      );
    }
  }
  for (const memory of [
    { span: 1, correct: 1 },
    { span: 10, correct: 8 },
    { span: 0, correct: 1 },
    { span: 4, correct: 0 },
    { span: 9, correct: 1 },
    { span: 5, correct: 3.5 },
    { span: 6, correct: 9 },
    { span: 6 },
    { span: 4, correct: 2, answers: ["321"] },
    { span: 4, correct: 2, digits: "123" },
    null,
  ])
    assert.equal(
      focusSchema.safeParse({ ...context, test: "memory", ...memory }).success,
      false,
    );
});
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
  const { digitSpan, recallAccuracy, sleep } = model.metrics;
  assert.equal(format(digitSpan, digitSpan.values[day(0)]), "—");
  assert.equal(Object.hasOwn(recallAccuracy.values, day(0)), false);
  assert.equal(digitSpan.values[day(1)], 0);
  assert.equal(format(recallAccuracy, recallAccuracy.values[day(3)]), "62.5%");
  assert.deepEqual(baseline(recallAccuracy, day(3)), { avg: 25, n: 2 });
  assert.deepEqual(baseline(digitSpan, day(3)), { avg: 3, n: 2 });
  const split = focusPattern(model, days(day(-1), day(1)), sleep, digitSpan);
  assert.equal(split.missing, 1);
  assert.equal(split.total, 2);
  assert.equal(split.difference, 6);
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
test("focus pairs the same morning's sleep, skips missing readings and compares like input methods", () => {
  const data = dashboard();
  for (let i = 0; i <= 12; i++) {
    data.focus[day(i)] = {
      ...check,
      reaction: { ...check.reaction, reaction: i % 2 ? 240 : 320 },
    };
    data.ring[day(i)] = { sleep: i % 2 ? 480 : 420 };
  }
  savedResult(data.focus[day(0)].reaction).reaction = 800;
  savedResult(data.focus[day(1)].reaction).input = "mouse";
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
      reaction: {
        ...check.reaction,
        recorded: `${d}T13:30:00Z`,
        missed: 0,
        slow: i % 2 ? 5 : 0,
      },
      matching: { ...check.matching, recorded: `${d}T13:30:00Z` },
    };
    data.workRatings[d] = {
      recorded: `${d}T20:00:00Z`,
      score: i % 2 ? 1 : 5,
      revision: recorded.revision,
    };
  }
  return data;
}

test("work compares the same morning and prior workout, skipping unknown days and later checks", () => {
  const data = workHistory(8);
  delete data.workRatings[day(1)];
  delete data.focus[day(0)];
  savedResult(data.focus[day(2)].reaction).recorded = `${day(2)}T17:00:00Z`; // exactly noon
  savedResult(data.focus[day(3)].reaction).recorded = `${day(3)}T21:00:00Z`;
  savedResult(data.focus[day(4)].reaction).input = "mouse";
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
test("work estimates use only completed morning spans and leave out adaptive accuracy", () => {
  const data = workHistory(24);
  for (let i = 0; i < 22; i++)
    data.focus[day(i)].memory = {
      ...recorded,
      recorded: `${day(i)}T13:30:00Z`,
      ...(i % 2 ? { span: 4, correct: 2 } : { span: 7, correct: 4 }),
    };
  savedResult(data.focus[day(20)].memory).recorded = `${day(20)}T20:00:00Z`;
  savedResult(data.focus[day(19)].memory).input = "keyboard";
  const report = workPatterns(
    buildModel(data, day(23)),
    days(day(-1), day(22)),
  );
  const row = report.rows.find((r) => r.id === "digitSpan");
  assert.equal(row?.total, 20);
  assert.equal(row?.difference, 4);
  assert.equal(row?.errors.size, 10);
  assert.equal(
    report.rows.some((r) => r.metric.id === "recallAccuracy"),
    false,
  );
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

test("partial days skip missing tests and a later test cannot move a morning result", () => {
  const data = dashboard();
  const today = day(1);
  data.focus[day(0)] = {
    matching: {
      ...check.matching,
      recorded: `${day(0)}T14:10:00Z`,
      alertness: 2,
      matches: 24,
    },
  };
  data.focus[today] = {
    reaction: {
      ...check.reaction,
      input: "keyboard",
      recorded: `${today}T21:30:00Z`,
      alertness: 1,
    },
    matching: {
      ...check.matching,
      recorded: `${today}T13:30:00Z`,
      alertness: 5,
      matches: 48,
    },
    memory: {
      ...recorded,
      input: "mouse",
      recorded: `${today}T14:00:00Z`,
      alertness: 3,
      span: 5,
      correct: 2,
    },
  };
  data.workRatings[today] = {
    revision: recorded.revision,
    recorded: `${today}T21:00:00Z`,
    score: 4,
  };
  const model = buildModel(data, today);
  const { alertness, reaction, matches, slowRate, digitSpan } = model.metrics;
  assert.equal(alertness.values[today], 5);
  assert.equal(Object.hasOwn(reaction.values, day(0)), false);
  assert.equal(Object.hasOwn(slowRate.values, day(0)), false);
  assert.equal(Object.hasOwn(digitSpan.values, day(0)), false);
  assert.deepEqual(baseline(matches, today), { avg: 24, n: 1 });
  const dates = [day(-1), day(0)];
  const late = focusPattern(model, dates, alertness, reaction);
  assert.equal(late.input, "keyboard");
  assert.equal(late.threshold, 1);
  assert.equal(late.missing, 1);
  assert.equal(late.unknown, 0);
  const early = focusPattern(model, dates, alertness, matches);
  assert.equal(early.difference, 24);
  assert.equal(early.input, "touch");
  assert.equal(early.threshold, 3.5);
  assert.equal(early.total, 2);
  const work = workPatterns(model, dates);
  assert.deepEqual(
    work.rows.map((r) => r.id),
    ["alertness", "matches", "digitSpan"],
  );
  assert.equal(work.rows.find((r) => r.id === "matches")?.input, "touch");
  assert.equal(work.rows.find((r) => r.id === "digitSpan")?.input, "mouse");
});

test("work patterns find each test’s latest input independently of overall check order", () => {
  const data = workHistory(12);
  savedResult(data.focus[day(10)].matching).input = "keyboard";
  delete data.focus[day(11)].matching;
  data.focus[day(11)].memory = {
    ...recorded,
    recorded: `${day(11)}T15:25:00Z`,
    input: "mouse",
    span: 3,
    correct: 1,
  };
  const model = buildModel(data, day(11));
  const dates = days(day(-1), day(10));
  const { matches, alertness } = model.metrics;
  const pattern = focusPattern(model, dates, alertness, matches);
  assert.equal(pattern.total, 1);
  assert.equal(pattern.unknown, 10);
  assert.equal(pattern.missing, 1);
  assert.equal(pattern.input, "keyboard");
  const results = workPatterns(model, dates);
  assert.equal(results.rows.find((r) => r.id === "matches")?.total, 1);
  assert.equal(results.rows.find((r) => r.id === "reaction")?.total, 12);
  assert.equal(results.rows.find((r) => r.id === "digitSpan")?.total, 1);
});
