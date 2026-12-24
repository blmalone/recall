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
    input.focus[d] = {
      reaction: {
        input: "touch",
        recorded: `${d}T09:00Z`,
        revision: "synthetic",
        alertness: 3,
        missed: 0,
        slow: 0,
        taps: 33,
        early: 0,
        reaction: matched ? 273 : 251,
      },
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
  present(input.focus[today].reaction).reaction = 1220;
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
  assert.equal(f.comparison?.left.avg, 273);
  assert.equal(f.comparison?.left.n, 83);
  assert.equal(f.comparison?.right.n, 281);
  assert.equal(f.comparison?.support, "repeated");
  assert.equal(f.comparison?.right.avg, (274 * 251 + 7 * 273) / 281);
  assert.match(present(f.morning).takeaway, /21 ms slower/);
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
  input.focus = {};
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
  input.focus = {};
  ring[day(1)] = ring[day(2)] = ring[today];
  delete ring[day(3)];
  const f = present(pattern());
  assert.equal(f.morning?.streak, 3);
  assert.match(present(f.morning).takeaway, /3rd morning in a row/);
  assert.equal(f.comparison, undefined);
});

test("same input and local time of day are required, and today's score never leaks into either group", () => {
  const { input, pattern } = example();
  input.settings.zone = "America/New_York";
  for (const i of [4, 8, 12]) {
    const r = present(input.focus[day(i)].reaction);
    r.reaction = 980;
    if (i === 4) r.input = "keyboard";
    else r.recorded = day(i) + (i === 8 ? "T18:00Z" : "T15:00Z");
  }
  delete input.focus[day(3)];
  const f = present(pattern());
  assert.equal(f.comparison?.left.n, 82);
  assert.equal(f.comparison?.right.n, 280);
  assert.equal(f.comparison?.note, "touch · before noon");
  present(input.focus[today].reaction).input = "keyboard";
  const sparse = present(pattern());
  assert.equal(sparse.comparison, undefined);
  assert.deepEqual(sparse.morning?.reactions, {
    similar: 1,
    other: 0,
    note: "keyboard · before noon",
  });
  assert.doesNotMatch(
    present(sparse.morning).takeaway,
    /slower|faster|typical/,
  );
});

test("the first covered outcome wins, even when it shows no gap or a different direction across periods", () => {
  const { input, pattern } = example(120);
  for (let i = 120; i >= 1; i--) {
    const d = day(i);
    const r = present(input.focus[d].reaction);
    input.workRatings[d] = {
      recorded: `${d}T19:00Z`,
      revision: "synthetic",
      score: i % 4 ? 1 : 5,
    };
    r.reaction = 236;
  }
  assert.equal(pattern()?.comparison?.support, "even");
  assert.match(present(present(pattern()).morning).takeaway, /about the same/);
  for (let i = 4; i <= 120; i += 4)
    present(input.focus[day(i)].reaction).reaction = i > 60 ? 221 : 290;
  const f = present(pattern());
  assert.equal(f.metric, "reaction");
  assert.equal(f.comparison?.support, "mixed");
  assert.doesNotMatch(present(f.morning).takeaway, /slower|faster/);
  input.focus = {};
  assert.equal(pattern()?.metric, "workFocus");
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
  for (let i = 1; i <= 120; i++) {
    const d = day(i);
    present(input.focus[d].reaction).reaction =
      i % 4 ? 251 : i === 4 ? 950 : 250;
    input.workRatings[d] = {
      score: i % 4 ? 3 : 5,
      revision: "x",
      recorded: `${d}T21:00Z`,
    };
  }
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
});
