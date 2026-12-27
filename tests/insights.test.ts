import test from "node:test";
import assert from "node:assert/strict";
import { shift } from "../lib/calendar";
import {
  discoveries,
  discoveryFact,
  type Discovery,
  type DiscoveryId,
} from "../lib/discoveries";
import { prepareHistory } from "../lib/brief-history";
import { discoverySample } from "./fixtures";

const today = "2026-11-03";
const day = (age: number) => shift(today, -age);
function find(items: Discovery[], id: DiscoveryId) {
  const result = items.find((item) => item.id === id);
  assert.ok(result, id);
  return result;
}

test("each question reserves its dates, including lead-in nights, within one period", () => {
  const { ring, sessions } = discoverySample(today);
  const results = discoveries(ring, today, sessions);
  assert.equal(results.length, 3);
  for (const item of results) {
    assert.equal(item.status, "repeated", item.id);
    const used = new Set<string>();
    for (const [index, { changed, usual }] of item.pairs.entries()) {
      const recent = index >= item.earlier.n;
      assert.ok(Math.abs(changed.index - usual.index) <= 42);
      for (const obs of [changed, usual]) {
        const span = item.id === "carryover" ? 4 : 1;
        for (let i = 0; i < span; i++) {
          const date = shift(obs.date, -i);
          assert.ok(date >= day(365) && date < today);
          assert.equal(date >= day(90), recent);
          assert.ok(!used.has(date));
          used.add(date);
        }
      }
      if (item.id !== "readiness") {
        assert.ok(changed.sleep && usual.sleep);
        assert.ok(Math.abs(changed.sleep - usual.sleep) <= 15);
        const weekend = (d: string) => [0, 6].includes(new Date(d).getUTCDay());
        assert.equal(weekend(changed.date), weekend(usual.date));
      }
    }
  }
  const strength = find(results, "readiness");
  assert.equal(strength.pairs.length, 26);
  assert.equal(strength.overall?.count, 22);
  assert.equal(strength.overall?.usual, 8);
  assert.equal(strength.overall?.delta, -36 / 26);
  assert.equal(discoveryFact(results)?.discovery?.id, "readiness");
  assert.match(discoveryFact(results)?.detail ?? "", /1.4 fewer reps/);
});

test("readiness compares one same-load lift per day and skips ambiguous sessions", () => {
  const { ring, sessions } = discoverySample(today);
  const low = sessions[day(14)][0];
  assert.ok(low.lifts);
  const top = low.lifts[0];
  const upper = { ...top, name: "Upper row", reps: 30 };
  for (const [date, list] of Object.entries(sessions)) {
    assert.ok(list[0].lifts);
    const lift = list[0].lifts[0];
    if (ring[date].readiness === 72) {
      lift.name = " Bench    PRESS ";
      list[0].lifts.push(upper);
    } else list[0].lifts.push({ ...upper, reps: 2 });
  }
  const results = find(discoveries(ring, today, sessions), "readiness");
  assert.equal(results.pairs.length, 26);
  assert.equal(results.overall?.delta, -36 / 26);
  assert.equal(results.pairs[0].lift?.kg, 50);
  for (const patch of [
    { kg: 51 },
    { kg: 0 },
    { assisted: true },
    { reps: 0 },
    { name: "Bench Press (Machine)" },
  ]) {
    const revised = structuredClone(sessions);
    for (const [date, [workout]] of Object.entries(revised)) {
      assert.ok(workout.lifts);
      const [lift] = workout.lifts;
      workout.lifts = [
        ring[date].readiness === 72 ? { ...lift, ...patch } : lift,
      ];
    }
    assert.equal(
      find(discoveries(ring, today, revised), "readiness").pairs.length,
      0,
    );
  }
  sessions[day(14)].push(low);
  const result = find(discoveries(ring, today, sessions), "readiness");
  assert.ok(result.pairs.every((p) => p.changed.date !== day(14)));
});

test("bedtime uses local midnight, matches on length, and does not select by HRV", () => {
  const { ring } = discoverySample(today);
  const timing = () => find(discoveries(ring, today), "timing");
  const original = timing();
  for (const { changed, usual } of original.pairs) {
    assert.equal(changed.reading, 25);
    assert.equal(usual.reading, -55);
    assert.equal(changed.baseline, -55);
    ring[changed.date].hrv = 95;
  }
  const changed = timing();
  assert.deepEqual(
    changed.pairs.map((p) => p.usual.date),
    original.pairs.map((p) => p.usual.date),
  );
  assert.ok(changed.overall && changed.overall.delta > 0);
  for (const row of Object.values(ring))
    if (row.bedtime === 25) row.sleep = 300;
  assert.equal(timing().pairs.length, 0);
});

test("the last night cannot replace a missing prior night or a personal reference", () => {
  const { ring } = discoverySample(today);
  const previous = () => find(discoveries(ring, today), "carryover");
  const matched = previous().pairs[0].changed;
  assert.ok(matched.baseline - matched.reading >= 30);
  assert.ok(matched.sleep && Math.abs(matched.sleep - matched.baseline) <= 30);
  delete ring[shift(matched.date, -2)];
  assert.ok(!previous().pairs.some((p) => p.changed.date === matched.date));
  delete ring[day(1)];
  assert.equal(previous().relevant, false);
  for (const date of Object.keys(ring)) if (date < day(19)) delete ring[date];
  assert.deepEqual(discoveries(ring, today), []);
  assert.deepEqual(discoveries({}, today), []);
});

test("today, future dates and recent-only history cannot confirm a result", () => {
  const { ring, sessions } = discoverySample(today);
  const before = discoveries(ring, today, sessions);
  ring[day(-1)] = { bedtime: 300, readiness: 1, rhr: 1, hrv: 1, sleep: 1 };
  ring[today] = { bedtime: -55, readiness: 84, rhr: 40, hrv: 100, sleep: 300 };
  const after = discoveries(ring, today, sessions);
  assert.equal(discoveryFact(after), undefined);
  for (const item of before)
    assert.deepEqual(item.pairs, find(after, item.id).pairs);
  const recent = discoveries(
    Object.fromEntries(Object.entries(ring).filter(([d]) => d >= day(90))),
    today,
    sessions,
  );
  assert.ok(recent.length > 0);
  for (const result of recent) {
    assert.equal(result.earlier.n, 0);
    assert.equal(result.status, "learning");
  }
  assert.equal(discoveryFact(recent), undefined);
});

test("reversals, tiny gaps and a single influential pair stay out of the brief", () => {
  const { ring } = discoverySample(today);
  ring[today].bedtime = 25;
  const timing = () => find(discoveries(ring, today), "timing");
  assert.equal(discoveryFact([timing()])?.discovery?.id, "timing");
  for (const [date, row] of Object.entries(ring))
    row.hrv = row.bedtime === 25 ? (date >= day(90) ? 90 : 55) : 70;
  assert.equal(timing().status, "mixed");
  assert.equal(discoveryFact([timing()]), undefined);
  for (const row of Object.values(ring)) row.hrv = row.bedtime === 25 ? 69 : 70;
  assert.equal(timing().status, "small");
  assert.equal(discoveryFact([timing()]), undefined);
  for (const row of Object.values(ring)) row.hrv = row.bedtime === 25 ? 60 : 70;
  const recent = timing().pairs.filter((p) => p.changed.date >= day(90));
  for (const pair of recent) ring[pair.changed.date].hrv = 70;
  ring[recent[0].changed.date].hrv = 20;
  assert.equal(timing().status, "mixed");
  assert.equal(discoveryFact([timing()]), undefined);
  // Every difference has the same sign, but the gap is tiny without one night.
  for (const pair of recent.slice(1)) ring[pair.changed.date].hrv = 69;
  assert.equal(timing().status, "mixed");
  // A large average with just a bare majority is not enough either.
  for (const [i, pair] of recent.entries())
    ring[pair.changed.date].hrv = i < 7 ? 45 : 72;
  assert.equal(timing().status, "mixed");
  for (const { changed } of timing().pairs) ring[changed.date].hrv = 75;
  assert.equal(timing().status, "repeated");
  assert.match(discoveryFact([timing()])?.detail ?? "", /5 ms higher/);
});

test("the approved daily brief and browser use the same dates and lifts, sending one aggregate", () => {
  const { ring, workouts, sessions } = discoverySample(today);
  const input = {
    today,
    settings: { zone: "America/New_York", weight: "kg" as const },
    workouts: workouts.map(({ lifts: _, ...workout }) => workout),
    habits: [],
    focus: {},
    workRatings: {},
    journal: {},
    includeDetails: false,
    connected: false,
    synced: null,
  };
  assert.ok(!prepareHistory(input).facts.some((f) => f.discovery));
  const history = prepareHistory(input, ring);
  const results = history.investigate({ checks: [], daysAgo: [] });
  const facts = results.facts.filter((f) => f.discovery);
  assert.deepEqual(facts, [discoveryFact(discoveries(ring, today, sessions))]);
  assert.equal(facts[0].oura, true);
  assert.doesNotMatch(JSON.stringify(facts), /rows|lifts|Bench|2026-/);
  assert.ok(results.facts.length <= 44);
});
