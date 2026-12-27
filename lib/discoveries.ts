import { days, shift } from "./calendar";
import type { Fact } from "./brief-facts";
import { median } from "./metrics";
import { exerciseKey, workingSets } from "./training";
import type { Daily, Lift, Ring, Workout, WorkoutDetail } from "./types";

// Leave today out of the evidence. It can make an existing finding relevant,
// but today's reading cannot be used to explain itself.
export const insightStart = (today: string) => shift(today, -395);
export const minimumPairs = 8;
export const minimumPeriod = 3;
export const questions = {
  readiness: {
    label: "Readiness & strength",
    question: "Does low readiness show up in your lifts?",
    unit: "reps",
    changed: "Low readiness",
    usual: "Usual readiness",
    floor: 0.5,
  },
  timing: {
    label: "Sleep timing",
    question: "Does HRV vary with bedtime on equally long nights?",
    unit: "ms",
    changed: "Later bedtime",
    usual: "Usual bedtime",
    floor: 3,
  },
  carryover: {
    label: "Sleep history",
    question: "Does your pulse reflect more than last night’s sleep?",
    unit: "bpm",
    changed: "After less sleep",
    usual: "After usual sleep",
    floor: 1,
  },
} as const;
export type DiscoveryId = keyof typeof questions;

type Candidate = {
  date: string;
  index: number;
  changed: boolean;
  reading: number;
  baseline: number;
};
type Night = Candidate & { sleep: number; outcome: number };
type GymDay = Candidate & { lifts: Lift[] };
type Observation = Candidate & { outcome: number; sleep?: number };
export type Pair = {
  changed: Observation;
  usual: Observation;
  lift?: Pick<Lift, "name" | "kg">;
};

function comparableLift(low: GymDay, normal: GymDay): Pair | undefined {
  // Choose the first common working weight in logged order, before looking
  // at rep differences. Each workout contributes at most one observation.
  for (const a of low.lifts) {
    const name = exerciseKey(a.name);
    const b = normal.lifts.find(
      (other) => exerciseKey(other.name) === name && a.kg === other.kg,
    );
    if (!b) continue;
    const { lifts: _lowLifts, ...changed } = low;
    const { lifts: _normalLifts, ...usual } = normal;
    return {
      changed: { ...changed, outcome: a.reps },
      usual: { ...usual, outcome: b.reps },
      lift: { name: a.name, kg: a.kg },
    };
  }
  return undefined;
}

function weekend(day: string) {
  const weekday = new Date(day).getUTCDay();
  return weekday === 0 || weekday === 6;
}
function comparableNight(changed: Night, usual: Night) {
  if (Math.abs(changed.sleep - usual.sleep) > 15) return;
  if (weekend(changed.date) !== weekend(usual.date)) return;
  return { changed, usual };
}

// Nearest preceding eligible date in either direction of exposure. Once a
// pair closes, a later observation cannot retrospectively improve that match.
// Reserve every night in a multi-night window, including the lead-in.
function pairDays<T extends Candidate>(
  rows: T[],
  span: number,
  compare: (changed: T, usual: T) => Pair | undefined,
) {
  const pairs: Pair[] = [];
  const used = new Set<number>();
  const free = (end: number) => {
    for (let offset = 0; offset < span; offset++)
      if (used.has(end - offset)) return false;
    return true;
  };
  for (const [i, row] of rows.entries()) {
    if (!free(row.index)) continue;
    for (let j = i - 1; j >= 0; j--) {
      const other = rows[j];
      const distance = row.index - other.index;
      if (distance > 42) break;
      if (
        distance < span ||
        row.changed === other.changed ||
        !free(other.index)
      )
        continue;
      const pair = row.changed ? compare(row, other) : compare(other, row);
      if (!pair) continue;
      pairs.push(pair);
      for (let offset = 0; offset < span; offset++) {
        used.add(other.index - offset);
        used.add(row.index - offset);
      }
      break;
    }
  }
  return pairs;
}

export const difference = (pair: Pair) =>
  pair.changed.outcome - pair.usual.outcome;
function summarize(pairs: Pair[], floor: number) {
  if (pairs.length < minimumPeriod) return;
  const deltas = pairs.map(difference);
  const total = deltas.reduce((sum, value) => sum + value, 0);
  const count = deltas.filter((v) => v * total > 0).length;
  const average = (side: "changed" | "usual") =>
    pairs.reduce((sum, p) => sum + p[side].outcome, 0) / pairs.length;
  return {
    delta: total / pairs.length,
    changed: average("changed"),
    usual: average("usual"),
    count,
    // A single extreme day must not turn a tiny gap into a headline. Count
    // ties in the denominator so a prescribed rep target can't look decisive.
    consistent:
      3 * count >= 2 * pairs.length &&
      deltas.every(
        (v) => (total - v) * Math.sign(total) >= floor * (pairs.length - 1),
      ),
  };
}

function evaluate(
  id: DiscoveryId,
  earlier: Pair[],
  recent: Pair[],
  relevant: boolean,
) {
  const pairs = [...earlier, ...recent];
  const { floor } = questions[id];
  const before = summarize(earlier, floor);
  const now = summarize(recent, floor);
  const overall =
    pairs.length >= minimumPairs ? summarize(pairs, floor) : undefined;
  function status(): "learning" | "small" | "mixed" | "repeated" {
    if (!overall || !before || !now) return "learning";
    // Display thresholds prevent rounding noise from getting a headline.
    // These checks describe repetition, not significance or causality.
    if (Math.abs(before.delta) < floor && Math.abs(now.delta) < floor)
      return "small";
    if (before.delta * now.delta > 0 && before.consistent && now.consistent)
      return "repeated";
    return "mixed";
  }
  return {
    id,
    pairs,
    overall,
    relevant,
    status: status(),
    earlier: { n: earlier.length, result: before },
    recent: { n: recent.length, result: now },
  };
}

export type Discovery = ReturnType<typeof evaluate>;
type Session = Pick<Workout, "lifts"> & Partial<Pick<WorkoutDetail, "detail">>;

function positive(n?: number): n is number {
  return n != null && Number.isFinite(n) && n > 0;
}
function reference(prior: Daily[], metric: "bedtime" | "sleep" | "readiness") {
  const values = prior
    .map((day) => day[metric])
    .filter((v): v is number =>
      metric === "bedtime" ? Number.isFinite(v) : positive(v),
    );
  return values.length >= 20 ? median(values) : undefined;
}

// Dashboard sessions are already grouped in the account's time zone. The
// optional server brief has set details instead of the dashboard's top lifts.
export function discoveries(
  ring: Ring,
  today: string,
  sessions: Record<string, Session[]> = {},
): Discovery[] {
  const dates = days(insightStart(today), today);
  const nights = dates.map((date) => ring[date] ?? {});
  const timing: Night[] = [],
    carryover: Night[] = [],
    gym: GymDay[] = [];
  const relevant = { readiness: false, timing: false, carryover: false };
  for (let index = 30; index < dates.length; index++) {
    const date = dates[index];
    const { bedtime, sleep, hrv, rhr, readiness } = nights[index];
    const prior = nights.slice(index - 30, index);
    if (
      positive(readiness) &&
      (date === today || sessions[date]?.length === 1)
    ) {
      const baseline = reference(prior, "readiness");
      if (baseline != null) {
        const changed = readiness <= baseline - 8;
        if (date === today) relevant.readiness = changed;
        else if (changed || Math.abs(readiness - baseline) <= 4) {
          const session = sessions[date][0];
          const lifts = (
            session.lifts ?? workingSets(session.detail ?? [])
          ).filter(
            (l) =>
              !l.assisted &&
              positive(l.kg) &&
              positive(l.reps) &&
              exerciseKey(l.name),
          );
          if (lifts.length)
            gym.push({
              date,
              index,
              reading: readiness,
              baseline,
              changed,
              lifts,
            });
        }
      }
    }

    if (!positive(sleep)) continue;
    if (bedtime != null && Number.isFinite(bedtime) && positive(hrv)) {
      const baseline = reference(prior, "bedtime");
      if (baseline != null) {
        const changed = bedtime - baseline >= 60;
        if (date === today) relevant.timing = changed;
        else if (changed || Math.abs(bedtime - baseline) <= 30)
          timing.push({
            date,
            index,
            reading: bedtime,
            baseline,
            changed,
            sleep,
            outcome: hrv,
          });
      }
    }

    if (!positive(rhr)) continue;
    const previous = prior.slice(-3).map((d) => d.sleep);
    if (!previous.every(positive)) continue;
    // Estimate usual sleep without the four nights we are comparing.
    const baseline = reference(prior.slice(0, -3), "sleep");
    if (baseline == null || Math.abs(sleep - baseline) > 30) continue;
    const reading = previous.reduce((sum, v) => sum + v, 0) / 3;
    const changed = reading <= baseline - 30;
    if (date === today) relevant.carryover = changed;
    else if (changed || Math.abs(reading - baseline) <= 15)
      carryover.push({
        date,
        index,
        reading,
        baseline,
        changed,
        sleep,
        outcome: rhr,
      });
  }

  const cutoff = dates.length - 91;
  const results: Discovery[] = [];
  function check<T extends Candidate>(
    id: DiscoveryId,
    rows: T[],
    span: number,
    compare: (changed: T, usual: T) => Pair | undefined,
  ) {
    if (!rows.length) return;
    const earlier = pairDays(
      rows.filter((r) => r.index >= 30 + span - 1 && r.index < cutoff),
      span,
      compare,
    );
    const recent = pairDays(
      rows.filter((r) => r.index >= cutoff + span - 1),
      span,
      compare,
    );
    results.push(evaluate(id, earlier, recent, relevant[id]));
  }
  check("readiness", gym, 1, (a, b) =>
    b.reading - a.reading >= 5 ? comparableLift(a, b) : undefined,
  );
  check("timing", timing, 1, (a, b) =>
    a.reading - b.reading >= 45 ? comparableNight(a, b) : undefined,
  );
  check("carryover", carryover, 4, (a, b) =>
    b.reading - a.reading >= 20 ? comparableNight(a, b) : undefined,
  );
  const priority = { repeated: 0, small: 1, mixed: 2, learning: 3 };
  return results.sort(
    (a, b) =>
      priority[a.status] - priority[b.status] ||
      (a.status === "learning" ? 0 : Number(b.relevant) - Number(a.relevant)) ||
      b.pairs.length - a.pairs.length,
  );
}

export function describeDifference(id: DiscoveryId, delta: number) {
  const amount = +Math.abs(delta).toFixed(1);
  if (id === "readiness")
    return `On low-readiness days, you averaged ${amount} ${delta > 0 ? "more" : "fewer"} ${amount === 1 ? "rep" : "reps"} on the same lift at the same weight.`;
  const direction = delta > 0 ? "higher" : "lower";
  return id === "timing"
    ? `Overnight HRV averaged ${amount} ms ${direction} on later nights of similar length.`
    : `Even after a typical night, resting heart rate averaged ${amount} bpm ${direction} when you’d slept less over the prior three nights.`;
}

// One relevant, repeated finding can occupy the existing brief slot. No
// individual pairs, dates or exercise names leave this calculation.
export function discoveryFact(items: Discovery[]): Fact | undefined {
  const item = items.find((d) => d.relevant && d.status === "repeated");
  if (!item?.overall) return;
  const { id, overall, pairs } = item;
  const summary = describeDifference(id, overall.delta);
  const context = {
    readiness: ["reps", "readiness"],
    timing: ["hrv", "bedtime"],
    carryover: ["rhr", "sleep"],
  } as const;
  const [metric, factor] = context[id];
  return {
    discovery: { id, summary },
    oura: true,
    standalone: true,
    paired: true,
    period: "365",
    metric,
    factor,
    label: questions[id].label,
    detail: `${summary} Same direction in ${overall.count} of ${pairs.length} matched pairs across the past year, including the last 90 days.`,
  };
}
