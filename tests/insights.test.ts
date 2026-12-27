import test from "node:test";
import assert from "node:assert/strict";
import { shift } from "../lib/calendar";
import {
  personalPatterns,
  patternFact,
  type PersonalPattern,
} from "../lib/insights";
import { prepareHistory } from "../lib/brief-history";
import { patternSample } from "./fixtures";

const today = "2026-11-03";
const day = (age: number) => shift(today, -age);
function find<K extends PersonalPattern["id"]>(rows: PersonalPattern[], id: K) {
  const result = rows.find(
    (r): r is Extract<PersonalPattern, { id: K }> => r.id === id,
  );
  assert.ok(result, id);
  return result;
}
test("bedtimes cross midnight, match the same weekday once and never borrow from the other period", () => {
  const { ring } = patternSample(today);
  ring[day(42)].wakeTime = undefined;
  const { patterns, matches } = personalPatterns(ring, today);
  const p = find(patterns, "bedtime");
  const used = new Set<string>();
  for (const { early, late, date } of p.rows) {
    assert.equal(late.bed - early.bed, 65);
    assert.equal(shift(date, -7), [early.date, late.date].sort()[0]);
    assert.equal(early.date >= day(89), late.date >= day(89));
    for (const d of [early.date, late.date]) {
      assert.ok(d >= day(364) && d <= today && d !== day(42));
      assert.ok(!used.has(d));
      used.add(d);
    }
  }
  assert.equal(p.earlierCount + p.recentCount, p.rows.length);
  assert.equal(p.total.less, p.rows.length);
  assert.equal(p.total.wake, 5);
  assert.equal(patternFact(matches)?.pattern?.id, "bedtime");
  const inverse = structuredClone(ring);
  for (const d of Object.keys(inverse)) {
    if (inverse[d].bedtime === 20) {
      inverse[d].sleep = 500;
      inverse[d].wakeTime = 560;
    }
  }
  const opposite = personalPatterns(inverse, today);
  assert.ok(find(opposite.patterns, "bedtime").total.change > 0);
  assert.match(patternFact(opposite.matches)?.detail ?? "", /slept more/);
});
test("short nights use one prior median for both nights. HRV uses each night's own prior month", () => {
  const { ring } = patternSample(today);
  delete ring[day(19)];
  ring[day(37)].hrv = Number.NaN;
  ring[day(-1)] = { sleep: 800, hrv: 50 };
  const { patterns } = personalPatterns(ring, today);
  const sleep = find(patterns, "sleep");
  assert.equal(sleep.total.loss, 78);
  assert.equal(sleep.total.next, 16);
  assert.equal(sleep.total.caughtUp, 0);
  assert.ok(
    sleep.rows.every(
      (r) => r.usual === 450 && r.date !== today && r.date !== day(20),
    ),
  );
  const hrv = find(patterns, "hrv");
  assert.ok(
    hrv.rows.every(
      (r) =>
        ![day(19), day(20), day(37), day(38), day(90), today].includes(r.date),
    ),
  );
  assert.equal(hrv.rows.length, 364 - 1 - 4);
  assert.ok(
    hrv.rows.every(
      (r) =>
        r.night.change === r.night.value - 80 &&
        r.next.change === r.next.value - 80,
    ),
  );
  assert.ok(hrv.total.low.percent > hrv.total.other.percent);
  for (let i = 20; i <= 40; i++) delete ring[day(i)];
  const gaps = personalPatterns(ring, today);
  assert.ok(!find(gaps.patterns, "sleep").rows.some((r) => r.date === day(16)));
  assert.ok(!find(gaps.patterns, "hrv").rows.some((r) => r.date === day(16)));
});
test("a sleep period ending before midnight does not gain a day", () => {
  const { ring } = patternSample(today);
  for (const r of Object.values(ring)) {
    r.bedtime = r.bedtime === 20 ? -360 : -425;
    r.wakeTime = 1380;
    r.sleep = 290;
  }
  const bed = find(personalPatterns(ring, today).patterns, "bedtime");
  assert.equal(bed.total.early.wake, -60);
  assert.equal(bed.total.late.wake - bed.total.late.bed, 300);
});
test("steps require two overnight pulses and known wear, and skip today and one-sided data", () => {
  const { ring } = patternSample(today);
  ring[day(7)].nonWear = 121;
  ring[day(9)].nonWear = undefined;
  ring[day(12)].steps = undefined;
  ring[day(15)].rhr = undefined;
  ring[day(23)].steps = 0;
  ring[day(23)].nonWear = 120;
  const steps = find(personalPatterns(ring, today).patterns, "steps");
  assert.equal(steps.total.high.before, 48);
  assert.equal(steps.total.high.after, 52);
  assert.equal(steps.total.other.before, 52);
  const seen = new Set(steps.rows.map((r) => r.date));
  for (const i of [0, 7, 9, 12, 15, 16, 90]) assert.ok(!seen.has(day(i)));
  assert.ok(seen.has(day(23)));
  for (const r of Object.values(ring)) r.steps = 11000;
  assert.ok(
    !personalPatterns(ring, today).patterns.some((p) => p.id === "steps"),
  );
});
test("only explicitly rated dates can support a clarity pattern", () => {
  const { ring, ratings } = patternSample(today);
  const sparse = personalPatterns(ring, today, {
    [today]: 1,
    [day(3)]: 2,
    [day(6)]: 3,
  });
  assert.equal(sparse.rated, 3);
  assert.equal(sparse.late, 1);
  assert.ok(!sparse.patterns.some((p) => p.id === "clarity"));
  const full = personalPatterns(ring, today, ratings);
  const p = find(full.patterns, "clarity");
  assert.equal(p.total.late.percent, 100);
  assert.equal(p.total.other.percent, 0);
  assert.equal(p.rows.length, full.rated);
  assert.ok(p.rows.every((r) => r.rating === ratings[r.date]));
});
test("sparse data, a change in direction and one exceptional night cannot make a bedtime headline in the brief", () => {
  const { ring } = patternSample(today);
  assert.deepEqual(personalPatterns({}, today).patterns, []);
  const shortHistory = Object.fromEntries(Object.entries(ring).slice(0, 11));
  assert.deepEqual(personalPatterns(shortHistory, today).patterns, []);
  const recent = personalPatterns(
    Object.fromEntries(Object.entries(ring).slice(0, 90)),
    today,
  );
  assert.ok(recent.matches.length > 0);
  assert.equal(patternFact(recent.matches), undefined);
  for (const [d, r] of Object.entries(ring)) {
    if (d < day(89) && r.bedtime === 20) {
      r.sleep = 510;
      r.wakeTime = 580;
    }
  }
  const bed = find(personalPatterns(ring, today).matches, "bedtime");
  assert.equal(patternFact([bed]), undefined);
  for (const row of Object.values(ring)) row.sleep = 420;
  ring[today].sleep = 340;
  const outlier = find(personalPatterns(ring, today).matches, "bedtime");
  assert.equal(outlier.total.sensitive, true);
  assert.equal(patternFact([outlier]), undefined);
});
test("only an approved ring contributes a compact comparison to a brief", () => {
  const { ring } = patternSample(today);
  const source = {
    today,
    settings: { zone: "America/New_York", weight: "kg" as const },
    workouts: [],
    habits: [],
    focus: {},
    workRatings: {},
    journal: {},
    includeDetails: true,
    connected: false,
    synced: null,
  };
  assert.equal(prepareHistory(source).facts.length, 0);
  const history = prepareHistory(source, ring);
  const results = history.investigate({ checks: [], daysAgo: [] });
  const selected = results.facts.filter((f) => f.pattern);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].pattern?.id, "bedtime");
  assert.equal(selected[0].oura, true);
  assert.doesNotMatch(JSON.stringify(selected), /rows|wakeTime|2026-/);
  assert.doesNotMatch(JSON.stringify(results.context), /rows|wakeTime|2026-/);
});

test("a lone extreme day cannot turn a weak sleep, pulse or HRV result into a brief", () => {
  const { ring } = patternSample(today);
  for (const [date, row] of Object.entries(ring)) {
    if (row.sleep === 466) row.sleep = 450;
    row.rhr = 52;
    if (date >= day(89)) row.hrv = 80;
  }
  ring[day(3)].sleep = 560;
  ring[day(1)].rhr = 37;
  // Eight separate low nights and just one pair of consecutive lows.
  for (const i of [0, 1, 10, 20, 30, 40, 50, 60, 70, 80]) ring[day(i)].hrv = 55;
  const patterns = personalPatterns(ring, today).patterns;
  for (const id of ["sleep", "steps", "hrv"] as const) {
    const item = find(patterns, id);
    assert.equal(item.recent?.sensitive, true, id);
    assert.equal(patternFact([item]), undefined, id);
  }
});
