import { days, shift } from "./calendar";
import type { Fact } from "./brief-facts";
import { median, sensitiveToOneDay } from "./metrics";
import type { Ring } from "./types";

// Use the same 365 wake dates on the dashboard and in the private brief.
// The preceding month supplies references only. Shorter histories are OK.
export const insightStart = (today: string) => shift(today, -394);

type Night = { date: string; bed: number; wake: number; sleep: number };
type BedtimePair = { date: string; early: Night; late: Night };
type ShortNight = { date: string; usual: number; sleep: number; next: number };
type StepDay = { date: string; steps: number; before: number; after: number };
type HrvNight = { value: number; change: number };
type HrvPair = { date: string; night: HrvNight; next: HrvNight };
type RatedDay = { date: string; bed: number; delay: number; rating: number };

function average<T>(rows: T[], get: (row: T) => number) {
  return rows.reduce((sum, row) => sum + get(row), 0) / rows.length;
}
function groups<T>(rows: T[], match: (row: T) => boolean, min: number) {
  const left = rows.filter(match),
    right = rows.filter((r) => !match(r));
  return Math.min(left.length, right.length) >= min
    ? { left, right }
    : undefined;
}
function rate<T>(rows: T[], match: (row: T) => boolean) {
  const count = rows.filter(match).length;
  return {
    n: rows.length,
    count,
    percent: Math.round((100 * count) / rows.length),
  };
}

function bedtime(rows: BedtimePair[], min: number) {
  if (rows.length < min) return;
  const side = (k: "early" | "late") => ({
    bed: average(rows, (row) => row[k].bed),
    wake: average(rows, (row) => row[k].wake),
    sleep: average(rows, (row) => row[k].sleep),
  });
  const early = side("early"),
    late = side("late");
  const changes = rows.map((r) => r.late.sleep - r.early.sleep);
  const sum = changes.reduce((a, b) => a + b, 0);
  return {
    early,
    late,
    change: Math.round(sum / rows.length),
    delay: Math.round(late.bed - early.bed),
    wake: Math.round(late.wake - early.wake),
    less: changes.filter((v) => v < 0).length,
    more: changes.filter((v) => v > 0).length,
    sensitive: changes.some((v) => (sum - v) * sum <= 0),
  };
}

// Each row spans two nights. If they overlap, leaving out a single night
// removes both affected comparisons. Also check each end of a run.
function sensitivePair<T extends { date: string }>(
  rows: T[],
  flips: (removed: T[]) => boolean,
) {
  let shared = false;
  return rows.some((row, i) => {
    if (!shared && flips([row])) return true;
    const next = rows[i + 1];
    shared = !!next && shift(row.date, 1) === next.date;
    return flips(shared ? [row, next] : [row]);
  });
}

function sleep(rows: ShortNight[], min: number) {
  if (rows.length < min) return;
  const sum = (entries: ShortNight[]) =>
    entries.reduce((total, r) => total + r.next - r.usual, 0);
  const change = sum(rows);
  return {
    loss: Math.round(average(rows, (r) => r.usual - r.sleep)),
    next: Math.round(change / rows.length),
    sensitive:
      change !== 0 &&
      sensitivePair(rows, (removed) => (change - sum(removed)) * change <= 0),
    caughtUp: rows.filter((r) => r.sleep + r.next >= 2 * r.usual).length,
  };
}

function steps(rows: StepDay[], min: number) {
  const both = groups(rows, (r) => r.steps >= 10000, min);
  if (!both) return;
  const side = (group: StepDay[]) => ({
    n: group.length,
    before: average(group, (r) => r.before),
    after: average(group, (r) => r.after),
  });
  const high = side(both.left),
    other = side(both.right);
  const sensitive =
    high.before !== other.before &&
    (sensitiveToOneDay(
      both.left.map((r) => r.before),
      high.before,
      other.before,
    ) ||
      sensitiveToOneDay(
        both.right.map((r) => r.before),
        other.before,
        high.before,
      ));
  return { high, other, sensitive };
}

function hrv(rows: HrvPair[], min: number) {
  const startsLow = (r: HrvPair) => r.night.change <= -15;
  const both = groups(rows, startsLow, min);
  if (!both) return;
  const repeats = (r: HrvPair) => r.next.change <= -15;
  const low = rate(both.left, repeats),
    other = rate(both.right, repeats);
  const gap = low.count / low.n - other.count / other.n;
  const sensitive =
    gap !== 0 &&
    sensitivePair(rows, (removed) => {
      const remainingLow = { ...low },
        remainingOther = { ...other };
      for (const r of removed) {
        const group = startsLow(r) ? remainingLow : remainingOther;
        group.n--;
        if (repeats(r)) group.count--;
      }
      const remaining =
        remainingLow.count / remainingLow.n -
        remainingOther.count / remainingOther.n;
      return remaining * gap <= 0;
    });
  return { low, other, sensitive };
}

function clarity(rows: RatedDay[], min: number) {
  const both = groups(rows, (r) => r.delay > 60, min);
  if (!both) return;
  const foggy = (r: RatedDay) => r.rating === 1;
  return { late: rate(both.left, foggy), other: rate(both.right, foggy) };
}

function pattern<K extends string, T extends { date: string }, S>(
  id: K,
  rows: T[],
  cutoff: string,
  summarize: (rows: T[], min: number) => S | undefined,
) {
  // Seven observations per group to display a result. Smaller subgroups
  // can show counts, but never a mean or rate with fewer than three.
  const total = summarize(rows, 7);
  if (!total) return;
  const earlier = rows.filter((r) => r.date < cutoff);
  const recent = rows.slice(earlier.length);
  return {
    id,
    rows,
    total,
    earlier: summarize(earlier, 3),
    recent: summarize(recent, 3),
    earlierCount: earlier.length,
    recentCount: recent.length,
  };
}

function valid(v?: number): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
function positive(v?: number): v is number {
  return valid(v) && v > 0;
}

export function personalPatterns(
  ring: Ring,
  today: string,
  ratings: Record<string, number> = {},
) {
  const dates = days(insightStart(today), today);
  const cutoff = shift(today, -89);
  const nights = dates.map((date) => ring[date] ?? {});
  const timeline = dates.slice(30).map((date, i) => {
    const {
      bedtime: bed,
      wakeTime,
      sleep,
      hrv,
      rhr,
      steps,
      nonWear,
    } = nights[i + 30];
    const prior = nights.slice(i, i + 30);
    function change(
      key: "bedtime" | "sleep" | "hrv",
      value: number,
      required = 20,
    ) {
      const values = prior
        .map((d) => d[key])
        .filter(key === "bedtime" ? valid : positive);
      return values.length >= required ? value - median(values) : undefined;
    }
    // Align a same-evening finish with a signed bedtime, so a 17:00
    // to 23:00 sleep period spans six hours instead of thirty.
    const wake =
      valid(wakeTime) && valid(bed) && wakeTime - bed > 1440
        ? wakeTime - 1440
        : wakeTime;
    const night =
      valid(bed) && valid(wake) && wake > bed && positive(sleep)
        ? { date, bed, wake, sleep }
        : undefined;
    const delay = valid(bed) ? change("bedtime", bed, 14) : undefined;
    const sleepChange = positive(sleep) ? change("sleep", sleep) : undefined;
    const diff = positive(hrv) ? change("hrv", hrv) : undefined;
    return {
      date,
      night,
      delay,
      bed,
      sleep,
      sleepChange,
      rhr,
      steps,
      nonWear,
      variability:
        diff != null && positive(hrv)
          ? { value: hrv, change: diff }
          : undefined,
    };
  });

  const beds: BedtimePair[] = [],
    short: ShortNight[] = [],
    movement: StepDay[] = [],
    variability: HrvPair[] = [],
    rated: RatedDay[] = [];
  const used = new Set<string>();
  for (const [i, day] of timeline.entries()) {
    const { date, night, bed, delay, sleep, sleepChange, rhr, steps, nonWear } =
      day;
    const rating = ratings[date];
    if (valid(bed) && delay != null && [1, 2, 3].includes(rating))
      rated.push({ date, bed, delay, rating });
    // Compare the same weekday, greedily in calendar order. Neither night
    // can appear in two pairs or straddle the recent/earlier boundary.
    const previous = timeline[i - 7]?.night;
    if (
      night &&
      previous &&
      !used.has(previous.date) &&
      (date < cutoff || previous.date >= cutoff)
    ) {
      const gap = Math.abs(night.bed - previous.bed);
      if (gap >= 45 && gap <= 75) {
        const [early, late] =
          night.bed < previous.bed ? [night, previous] : [previous, night];
        beds.push({ date, early, late });
        used.add(date);
        used.add(previous.date);
      }
    }
    const next = timeline[i + 1];
    if (!next || next.date === cutoff) continue;
    if (
      positive(sleep) &&
      sleepChange != null &&
      sleepChange <= -60 &&
      positive(next.sleep)
    )
      short.push({ date, usual: sleep - sleepChange, sleep, next: next.sleep });
    if (
      valid(steps) &&
      steps >= 0 &&
      valid(nonWear) &&
      nonWear >= 0 &&
      nonWear <= 120 &&
      positive(rhr) &&
      positive(next.rhr)
    )
      movement.push({ date, steps, before: rhr, after: next.rhr });
    if (day.variability && next.variability)
      variability.push({
        date,
        night: day.variability,
        next: next.variability,
      });
  }

  const patterns = [
    pattern("bedtime", beds, cutoff, bedtime),
    pattern("sleep", short, cutoff, sleep),
    pattern("steps", movement, cutoff, steps),
    pattern("hrv", variability, cutoff, hrv),
    pattern("clarity", rated, cutoff, clarity),
  ].filter((p) => p != null);
  const last = timeline[timeline.length - 1];
  const yesterday = movement.at(-1);
  // Pick on relevance to today, never on the size of a difference.
  const relevant = {
    bedtime: !!last.night && (last.delay ?? 0) >= 45,
    sleep: (last.sleepChange ?? 0) <= -60,
    steps:
      !!yesterday &&
      yesterday.date === shift(today, -1) &&
      yesterday.steps >= 10000,
    hrv: (last.variability?.change ?? 0) <= -15,
    clarity: (last.delay ?? 0) > 60,
  };
  const matches = patterns.filter(({ id }) => relevant[id]);
  const late = rated.filter((r) => r.delay > 60).length;
  return { patterns, matches, rated: rated.length, late };
}
export type PersonalPattern = ReturnType<
  typeof personalPatterns
>["patterns"][number];
export type PatternId = PersonalPattern["id"];

// Only surface a finding in the brief when it fits today and the earlier
// and recent samples support it. Mixed results remain visible in Insights.
export function patternFact(matches: PersonalPattern[]): Fact | undefined {
  for (const item of matches) {
    if (item.id === "clarity" || !item.earlier || !item.recent) continue;
    if (item.total.sensitive || item.earlier.sensitive || item.recent.sensitive)
      continue;
    const base = {
      oura: true,
      standalone: true,
      paired: true,
      period: "365" as const,
    };
    const n = item.rows.length;
    if (item.id === "bedtime") {
      const { total, earlier, recent } = item;
      if (earlier.change * recent.change <= 0) continue;
      const less = total.change < 0;
      const count = less ? total.less : total.more;
      if (count <= n / 2 || total.change === 0) continue;
      return {
        ...base,
        pattern: {
          id: item.id,
          summary: `You slept ${less ? "less" : "more"} on ${count} of ${n} later nights.`,
        },
        metric: "sleep",
        factor: "bedtime",
        label: "Sleep timing",
        detail: `You slept ${less ? "less" : "more"} on the later night in ${count} of ${n} pairs of nights a week apart, with bedtimes about an hour apart.`,
      };
    }
    if (item.id === "sleep") {
      const { total, earlier, recent } = item;
      if (earlier.next * recent.next <= 0 || total.next === 0) continue;
      return {
        ...base,
        pattern: {
          id: item.id,
          summary: `After short nights, you slept ${Math.abs(total.next)} min ${total.next > 0 ? "more" : "less"} than usual.`,
        },
        metric: "sleep",
        label: "After a short night",
        detail: `After ${n} nights at least an hour short, you averaged ${Math.abs(total.next)} minutes ${total.next > 0 ? "more" : "less"} sleep than usual the next night.`,
      };
    }
    if (item.id === "steps") {
      const { total, earlier, recent } = item;
      const gap = (s: typeof total) => s.high.before - s.other.before;
      if (
        gap(earlier) * gap(recent) <= 0 ||
        Math.abs(gap(total)) < 0.5 ||
        gap(earlier) * gap(total) <= 0
      )
        continue;
      return {
        ...base,
        pattern: {
          id: item.id,
          summary: `Your resting pulse was ${gap(total) > 0 ? "higher" : "lower"} before 10k-step days.`,
        },
        metric: "rhr",
        factor: "steps",
        label: "Before high-step days",
        detail: `Your resting heart rate was already ${Math.abs(gap(total)).toFixed(1)} bpm ${gap(total) > 0 ? "higher" : "lower"} before ${total.high.n} days with 10,000+ steps than before ${total.other.n} days with fewer steps.`,
      };
    }
    if (item.id === "hrv") {
      const { total, earlier, recent } = item;
      const gap = (s: typeof total) => s.low.percent - s.other.percent;
      if (gap(earlier) * gap(recent) <= 0 || gap(earlier) * gap(total) <= 0)
        continue;
      return {
        ...base,
        pattern: {
          id: item.id,
          summary: `Low HRV repeated on ${total.low.count} of ${total.low.n} occasions.`,
        },
        metric: "hrv",
        label: "Consecutive low HRV",
        detail: `HRV was at least 15 ms below your usual level again after ${total.low.count} of ${total.low.n} low nights, compared with ${total.other.count} of ${total.other.n} other nights.`,
      };
    }
  }
  return undefined;
}
