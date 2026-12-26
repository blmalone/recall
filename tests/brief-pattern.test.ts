import test from "node:test";
import assert from "node:assert/strict";
import { shift } from "../lib/calendar";
import {
  checkHistory,
  prepareHistory,
  type HistoryInput,
  type HistoryPlan,
  type Track,
} from "../lib/brief-history";
import {
  bedtimeLookback,
  clarityBedtimes,
  compareGroups,
  matchMorning,
  similarMornings,
} from "../lib/brief-pattern";
import { ringTracks } from "../lib/brief-oura";
import { buildModel } from "../lib/metrics";
import { overnight } from "../lib/overnight";
import { interpret, model } from "../lib/brief-model";
import type { Ring } from "../lib/types";

const today = "2026-06-01";
const day = (i: number) => shift(today, -i);

function present<T>(item: T | undefined) {
  assert.ok(item !== undefined);
  return item;
}

function example(count = 410) {
  const input: HistoryInput = {
    today,
    settings: { weight: "kg", zone: "UTC" },
    connected: false,
    synced: null,
    workouts: [],
    habits: [],
    journal: {},
    workRatings: {},
    focus: {},
    includeDetails: false,
  };
  const ring: Ring = {};
  for (let i = count; i >= 0; i--) {
    const d = day(i);
    const matched = i % 4 === 0;
    // Today's low readings are higher than some older ordinary days.
    const base = i > 180 ? 50 : 80;
    ring[d] = { hrv: base - (matched ? 13 : 0), rhr: matched ? 65 : 52 };
    input.journal[d] = {
      revision: "test",
      recorded: d,
      entry: { clarity: matched ? 1 : 2 },
    };
  }
  function pattern() {
    return similarMornings(input, ringTracks(ring, today));
  }
  return { input, ring, pattern };
}

test("similar mornings use rolling personal references, not today's cutoffs, and exclude today, missing nights and future readings", () => {
  const { ring, input, pattern } = example();
  delete ring[day(4)].rhr;
  ring[day(-1)] = { hrv: 1, rhr: 99 };
  input.journal[today].entry.clarity = 3;
  const f = present(pattern());
  assert.deepEqual(
    f.morning?.conditions.map((c) => [c.metric, c.side]),
    [
      ["hrv", "lower"],
      ["rhr", "upper"],
    ],
  );
  assert.equal(f.morning?.total, 364);
  // 91 possible dates, minus a missing night and seven while the
  // reference window catches up with a changed personal baseline.
  assert.equal(f.morning?.similar, 83);
  assert.deepEqual(f.morning?.recent, { similar: 6, total: 29 });
  assert.equal(f.comparison?.left.avg, 100);
  assert.equal(f.comparison?.left.n, 83);
  assert.equal(f.comparison?.right.n, 281);
  assert.equal(f.comparison?.support, "repeated");
  assert.equal(f.comparison?.right.avg, 700 / 281);
  assert.match(present(f.morning).takeaway, /foggy on 83 of 83 .*7 of 281/);
  const tracks = Object.fromEntries(
    ringTracks(ring, today).map((t) => [t.id, t]),
  );
  assert.equal(
    matchMorning(present(f.morning).conditions, tracks, day(4)),
    undefined,
  );
  assert.equal(
    matchMorning(present(f.morning).conditions, tracks, day(208)),
    true,
  );
  assert.equal(
    matchMorning(present(f.morning).conditions, tracks, day(209)),
    false,
  );
  assert.equal(
    matchMorning(present(f.morning).conditions, tracks, day(397)),
    undefined,
  );
});

test("on-device comparisons use the same days and outcomes with no ring access for AI", () => {
  const { input, ring, pattern } = example();
  delete ring[day(4)].rhr;
  const local = () =>
    overnight(
      buildModel(
        {
          ...input,
          ring,
          email: "member@example.org",
          member: true,
          secureSetup: true,
          sources: {},
          dailyBrief: { available: true, enabled: true, scope: "history" },
        },
        today,
      ),
    );
  assert.deepEqual(local()?.pattern, pattern());
  assert.equal(local()?.pattern?.comparison?.left.n, 83);
  input.journal = {};
  for (let i = 1; i <= 300; i++)
    input.journal[day(i)] = {
      entry: { mood: i % 4 === 0 ? 4 : 2, note: "Private text" },
      recorded: `${day(i)}T16:00Z`,
      revision: "sample",
    };
  assert.equal(local()?.pattern?.metric, "mood");
  assert.deepEqual(local()?.pattern, pattern());
  assert.doesNotMatch(JSON.stringify(local()), /Private text/);
  const history = prepareHistory(input);
  assert.equal(history.catalog.morning, undefined);
  assert.ok(history.facts.every((f) => !f.oura && !f.morning));
  ring[today] = { deep: 140 };
  for (let i = 1; i <= 100; i++) ring[day(i)].deep = 70;
  const deep = present(local());
  assert.equal(deep.pattern?.morning?.conditions[0].metric, "deep");
  assert.ok(deep.evidence.some((f) => f.metric === "deep"));
});

test("one signal must reach the outer tenth. Ties, insufficient references and ordinary days stay quiet", () => {
  const { ring, pattern } = example(120);
  ring[today] = { hrv: 67 }; // ties on about a quarter of preceding mornings
  assert.equal(pattern(), undefined);
  ring[today] = { hrv: 65 };
  assert.equal(pattern()?.morning?.conditions.length, 1);
  ring[today] = { hrv: 80, rhr: 52 };
  assert.equal(pattern(), undefined);
  assert.equal(example(13).pattern(), undefined);
  assert.equal(example(27).pattern(), undefined);
});

test("a run stops at a missing date, even when the next observed date matches", () => {
  const { input, ring, pattern } = example(135);
  input.journal = {};
  ring[day(1)] = ring[day(2)] = ring[today];
  delete ring[day(3)];
  const f = present(pattern());
  assert.equal(f.morning?.streak, 3);
  assert.match(present(f.morning).takeaway, /3rd morning in a row/);
  assert.equal(f.comparison, undefined);
});

test("only explicit clarity reports count, regardless of mood, historical tests or today's check-in", () => {
  const { input, pattern } = example(120);
  const original = present(pattern()?.comparison);
  input.journal[day(4)].entry = { mood: 5 };
  delete input.journal[day(3)];
  input.workRatings[day(4)] = { score: 1, recorded: today, revision: "sample" };
  input.journal[today].entry.clarity = 3;
  const f = present(pattern());
  assert.equal(f.metric, "clarity");
  assert.equal(f.comparison?.left.n, original.left.n - 1);
  assert.equal(f.comparison?.right.n, original.right.n - 1);
  assert.equal(f.comparison?.right.avg, 0);
  assert.equal(f.comparison?.left.avg, 100);
  for (const row of Object.values(input.journal))
    if (row.entry.clarity === 1) row.entry.clarity = 3;
  assert.match(present(pattern()?.morning).takeaway, /felt sharp/);
  for (const row of Object.values(input.journal))
    if (row.entry.clarity === 2) delete row.entry.clarity;
  assert.equal(pattern()?.comparison, undefined);
});

test("the first covered outcome wins, even for a flat or mixed result", () => {
  const { input, pattern, ring } = example(120);
  for (let i = 120; i >= 1; i--) {
    input.journal[day(i)].entry = { mood: 3 };
    Object.assign(ring[day(i)], { stress: i % 4 ? 10 : 90, nonWear: 30 });
  }
  assert.equal(pattern()?.comparison?.support, "even");
  assert.match(present(pattern()?.morning).takeaway, /about the same/);
  for (let i = 4; i <= 120; i += 4)
    input.journal[day(i)].entry.mood = i > 60 ? 2 : 5;
  const f = present(pattern());
  assert.equal(f.metric, "mood");
  assert.equal(f.comparison?.support, "mixed");
  assert.doesNotMatch(present(f.morning).takeaway, /lower|higher/);
  input.journal = {};
  assert.equal(pattern()?.metric, "stress");
  assert.equal(pattern()?.comparison?.support, "repeated");
});

test("single-day reversals and sparse cohorts are not promoted", () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      matched: i % 2 === 0,
      value: i % 2 ? 251 : 250,
    }));
  const check = (p: ReturnType<typeof rows>) =>
    compareGroups(p, "yes", "no", "ms");
  const sensitive = rows(30);
  sensitive[0].value = 500;
  assert.equal(check(sensitive), undefined);
  assert.equal(check(rows(13)), undefined);
  assert.equal(check(rows(14))?.support, "repeated");
  assert.equal(
    check(rows(30).sort((a, b) => Number(a.matched) - Number(b.matched)))
      ?.support,
    "limited",
  );
  const { input, pattern } = example(120);
  for (let i = 1; i <= 120; i++)
    input.journal[day(i)].entry = { mood: i === 4 ? 5 : 3 };
  assert.equal(present(pattern()).comparison, undefined);
});

test("planner questions cannot run backwards through sleep, reuse a check with a new window or exceed eight", () => {
  const { input, ring } = example(130);
  for (let i = 0; i < 10; i++)
    input.habits.push({
      id: `h${i}`,
      name: `Habit ${i}`,
      unit: "min",
      values: Object.fromEntries(
        Array.from({ length: 124 }, (_, d) => [day(d), d % 4 === 1 ? 30 : 0]),
      ),
    });
  const history = prepareHistory(input, ring);
  const index = (name: string) =>
    history.catalog.series.findIndex((row) => row[2] === name);
  const checks: HistoryPlan["checks"] = input.habits.map((h) => ({
    factor: index(h.name),
    outcome: index("HRV"),
    window: "90",
    lag: 1,
    split: "logged",
  }));
  const checked = (q: HistoryPlan["checks"]) =>
    history
      .investigate({ checks: q, daysAgo: [] })
      .facts.filter((f) => f.factor != null).length;
  assert.equal(checked(checks), 8);
  assert.equal(checked([checks[0], { ...checks[0], window: "all" }]), 1);
  assert.equal(checked([{ ...checks[0], lag: 0 }]), 0);
  assert.equal(prepareHistory(input).catalog.morning, undefined);
  assert.ok(!prepareHistory(input).facts.some((f) => f.morning || f.oura));
});

test("the writer sees the approved observation and uncertainty, never chart arrays or a fragile direction", async (t) => {
  const { input, ring } = example(120);
  const morning = present(similarMornings(input, ringTracks(ring, today)));
  const tracks: Track[] = [
    {
      id: "training",
      group: "Hevy",
      name: "Training",
      unit: "min",
      values: {},
    },
    { id: "hrv", group: "Oura", name: "HRV", unit: "ms", values: {} },
  ];
  for (let i = 1; i <= 30; i++) {
    tracks[0].values[day(i)] = i % 2 ? 30 : 0;
    tracks[1].values[day(i - 1)] = i % 2 ? (i > 16 ? 44 : 86) : 52;
  }
  const mixed = present(
    checkHistory(tracks, today, {
      factor: 0,
      outcome: 1,
      window: "30",
      lag: 1,
      split: "logged",
    }),
  );
  assert.equal(mixed.comparison?.support, "mixed");
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic";
  t.after(() => {
    if (key == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  });
  let copy = {
    headline: "Lower HRV, higher resting heart rate",
    insight: "",
    evidence: [0],
  };
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: { body: string }) => {
      const body = JSON.parse(init.body);
      const { observations } = JSON.parse(body.input);
      assert.equal(observations[0].followUp, present(morning.morning).takeaway);
      assert.equal(observations[1].support, "mixed");
      assert.doesNotMatch(
        body.input,
        /52 ms|44 ms|86 ms|synthetic|revision|recorded|comparison":|reading":/,
      );
      assert.equal(body.store, false);
      assert.equal(body.reasoning.effort, "high");
      assert.equal(body.text.format.schema.properties.watch, undefined);
      return Response.json({
        status: "completed",
        model,
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: JSON.stringify(copy) }],
          },
        ],
      });
    },
  );
  const context = { details: [], heightCm: undefined, weightKg: undefined };
  assert.equal(
    (await interpret([morning, mixed], context)).evidence[0],
    morning,
  );
  copy = {
    headline: "Higher HRV",
    insight: "Your HRV averaged 52 ms.",
    evidence: [1],
  };
  await assert.rejects(
    interpret([morning, mixed], context),
    /Unsupported value/,
  );
  copy = {
    headline: "Lower mental clarity",
    insight: "You felt foggy.",
    evidence: [1],
  };
  await assert.rejects(
    interpret([morning, mixed], context),
    /Unsupported clarity claim/,
  );
});

test("ring-only mornings compare observed full days without inferring focus or using today's totals", () => {
  const { input, ring, pattern } = example(120);
  input.journal = {};
  for (let i = 0; i <= 120; i++) {
    Object.assign(ring[day(i)], {
      stress: i % 4 ? 90 : 120,
      restored: i % 4 ? 60 : 15,
      nonWear: 30,
    });
  }
  ring[today].stress = 900;
  const first = present(pattern());
  assert.equal(first.metric, "stress");
  assert.equal(first.comparison?.left.avg, 120);
  assert.equal(first.comparison?.right.avg, 90);
  assert.match(present(first.morning).takeaway, /30 minutes more high stress/);
  assert.doesNotMatch(
    present(first.morning).takeaway,
    /focus|concentration|feel|test/,
  );
  ring[day(4)].nonWear = 121;
  delete ring[day(8)].nonWear;
  delete ring[day(12)].stress;
  const result = present(pattern());
  assert.equal(result.comparison?.left.n, present(first.comparison).left.n - 3);
  assert.equal(result.comparison?.right.n, first.comparison?.right.n);
  const local = overnight(
    buildModel(
      {
        ...input,
        email: "demo@example.org",
        secureSetup: true,
        sources: {},
        ring,
      },
      today,
    ),
  );
  assert.deepEqual(local?.pattern, result);
  assert.equal(
    prepareHistory(input).facts.some((f) => f.oura),
    false,
  );
  for (const row of Object.values(ring)) delete row.stress;
  assert.equal(pattern()?.metric, "restored");
  assert.match(
    present(pattern()?.morning).takeaway,
    /45 minutes less restored time/,
  );
  for (const row of Object.values(ring)) delete row.nonWear;
  assert.equal(pattern()?.comparison, undefined);
  assert.doesNotMatch(
    present(pattern()?.morning).takeaway,
    /restored|stress|test/,
  );
});

test("bedtime uses preceding nights across midnight and compares only checked-in days", () => {
  const { input, ring } = example(120);
  const bedtimes: Record<string, number> = {};
  const range = { from: day(120), to: day(1) };
  for (let i = 120; i >= 1; i--) {
    const d = day(i);
    const bedtime = i % 4 === 0 ? 45 : -30;
    ring[d].bedtime = bedtimes[d] = bedtime;
  }
  input.journal[day(8)].entry = { mood: 3 };
  delete bedtimes[day(3)];
  bedtimes[day(12)] = 30; // Exactly one hour later is below the threshold.
  const result = present(clarityBedtimes(input.journal, bedtimes, range));
  assert.match(
    result.summary,
    /24 of 25 foggy check-ins.*0 of 79 other check-ins/,
  );
  assert.ok(
    prepareHistory(input, ring).facts.some(
      (f) => f.overlay === "bedtime" && f.oura,
    ),
  );
  assert.ok(!prepareHistory(input).facts.some((f) => f.overlay === "bedtime"));
  assert.equal(
    clarityBedtimes(input.journal, bedtimes, { ...range, from: day(20) }),
    undefined,
  );
  const first = { from: day(120), to: day(107) };
  assert.equal(clarityBedtimes(input.journal, bedtimes, first), undefined);
  for (const d of Object.keys(input.journal))
    if (input.journal[d].entry.clarity !== 1) delete input.journal[d];
  const sparse = present(clarityBedtimes(input.journal, bedtimes, range));
  assert.equal(sparse.paired, false);
  assert.match(sparse.summary, /24 of 25 foggy check-ins.*25 of 105 nights/);
  assert.match(sparse.method, /Skipped days stay unrated/);
  assert.ok(
    !prepareHistory(input, ring).facts.some((f) => f.overlay === "bedtime"),
  );
});

test("extra bedtime history requires enough reports of one kind within the selected dates", () => {
  const { input } = example(120);
  const month = () => bedtimeLookback(input.journal, day(30), day(1));
  for (let i = 1; i <= 30; i++) input.journal[day(i)].entry = { clarity: 2 };
  assert.equal(month(), undefined);
  input.journal[day(1)].entry = { clarity: 3 };
  input.journal[day(2)].entry = { clarity: 3 };
  input.journal[day(3)].entry = { clarity: 1 };
  assert.equal(month(), undefined);
  input.journal[day(30)].entry = { clarity: 3 };
  assert.equal(month(), day(60));
  assert.equal(bedtimeLookback(input.journal, day(7), day(1)), undefined);
});

test("occasional check-ins describe recorded nights without inventing a comparison group", () => {
  const { input } = example(120);
  const range = { from: day(90), to: day(1) };
  const nights = Object.fromEntries(
    Array.from({ length: 120 }, (_, i) => [day(i + 1), i % 4 === 0 ? 70 : -30]),
  );
  for (const d of Object.keys(input.journal)) {
    if (![day(1), day(12), day(53)].includes(d)) delete input.journal[d];
    else input.journal[d].entry = { clarity: 3 };
  }
  const result = present(clarityBedtimes(input.journal, nights, range));
  assert.equal(result.paired, false);
  assert.match(result.summary, /2 of 3 sharp check-ins.*23 of 90 nights/);
  delete nights[day(1)];
  assert.equal(clarityBedtimes(input.journal, nights, range), undefined);
});
