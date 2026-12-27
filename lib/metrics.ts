import { dayAt, days, shift } from "./calendar";
import { distanceUnit } from "./activities";
import { memoryRounds, readingFor, slowRate, type FocusInput } from "./focus";
import { clarityLabels, screenScore } from "./journal";
import { trainingDays } from "./training";
import { convertKg, type Dashboard, type Workout, type Habit } from "./types";

export type Metric = {
  id: string;
  name: string;
  unit: string;
  color: string;
  group: "Oura" | "Hevy" | "HabitKit" | "Training" | "Focus" | "Mood";
  values: Record<string, number>;
  bars?: boolean;
  /** Training amounts add up across a week or month. */
  total?: boolean;
  /** Sessions without the selected measurement, by day or plotted period. */
  omitted?: Record<string, number>;
  note?: string;
  section?: string;
};
export { mint, lilac, peach } from "./signals";
import { signals, signalKeys, peach, mint, sky, lilac } from "./signals";
const focusMetrics = {
  slowRate: [
    "Slow or missed",
    "%",
    peach,
    "Share of cues answered in 500 ms or more or missed after two seconds. Early taps are excluded. Lower is better.",
  ],
  reaction: [
    "Reaction time",
    "ms",
    mint,
    "Typical tap time over three minutes (median). Lower is faster. Device and input choice affect timing.",
  ],
  alertness: [
    "Felt alertness",
    "/5",
    lilac,
    "Your rating before the first saved test of the day, from 1 (foggy) to 5 (sharp).",
  ],
  matches: [
    "Symbol matches",
    "correct",
    sky,
    "Correct matches in 90 seconds. Practice can improve your results.",
  ],
  errors: [
    "Matching errors",
    "errors",
    peach,
    "Incorrect symbol matches in 90 seconds.",
  ],
  digitSpan: [
    "Digit span",
    "digits",
    lilac,
    "Longest sequence recalled exactly in reverse. Zero means no sequence was correct. Practice can improve scores.",
  ],
  recallAccuracy: [
    "Recall accuracy",
    "%",
    sky,
    `Share of ${memoryRounds} sequences reversed exactly. Passes count as misses. Difficulty adapts, so compare with digit span.`,
  ],
} as const;
const focusKeys = Object.keys(focusMetrics) as (keyof typeof focusMetrics)[];
export type Model = ReturnType<typeof buildModel>;
export function buildModel(
  data: Dashboard,
  today = dayAt(new Date(), data.settings.zone),
) {
  const metrics: Record<string, Metric> = {};
  const activityDates = new Set<string>();
  const distance = distanceUnit(data.settings.weight);
  const amounts = {
    workoutDistance: "meters",
    workoutMinutes: "elapsed",
    workoutCalories: "kcal",
  } as const;
  for (const signal of signals) {
    const total = signal.id === "ringWorkouts" || signal.id in amounts;
    metrics[signal.id] = {
      ...signal,
      unit: signal.unit === "km" ? distance.unit : signal.unit,
      group: "Oura",
      values: {},
      bars: total || signal.unit === "sessions",
      total,
    };
  }
  for (const [day, row] of Object.entries(data.ring)) {
    activityDates.add(day);
    for (const k of signalKeys) {
      const value = row[k];
      if (value != null)
        metrics[k].values[day] =
          metrics[k].unit === "mi" ? (value * 1000) / distance.meters : value;
    }
  }
  // A gap in ring wear is not a no-workout day. Only compare completed,
  // observed days from the first log in each independent collection.
  for (const key of ["ringWorkouts", "sessions"] as const) {
    const logs = metrics[key].values;
    const first = Object.keys(logs).sort()[0];
    if (
      !first ||
      data.sources.oura?.unavailable?.includes(
        key === "sessions" ? "Sessions" : "Workouts",
      )
    )
      continue;
    for (const [day, row] of Object.entries(data.ring)) {
      if (day < first || day >= today || logs[day] != null) continue;
      if ((row.steps ?? 0) > 0 && row.nonWear != null && row.nonWear < 720)
        logs[day] = 0;
    }
  }
  // Type-specific comparisons need complete activity details. An archived
  // daily total alone cannot say whether a run took place.
  const activities = data.sources.oura?.activities ?? [];
  // Daily exports can contain totals without individual activity details.
  // Keep those totals and only count omissions we can identify.
  for (const [id, field] of Object.entries(amounts)) {
    const metric = metrics[id];
    if (!Object.keys(metric.values).length) continue;
    const omitted: Record<string, number> = {};
    for (const row of activities) {
      if (row[field] == null) omitted[row.day] = (omitted[row.day] ?? 0) + 1;
    }
    for (const [day, count] of Object.entries(metrics.ringWorkouts.values)) {
      if (!count) metric.values[day] ??= 0;
      else if (metric.values[day] == null) omitted[day] = count;
    }
    metric.omitted = omitted;
  }
  const eventsByDay = new Map<string, number>();
  const types = new Map<string, Metric>();
  for (const event of activities) {
    if (event.sport === "Activity") continue;
    eventsByDay.set(event.day, (eventsByDay.get(event.day) ?? 0) + 1);
    const id = `activity:${event.sport}`;
    const metric: Metric = types.get(id) ?? {
      id,
      name: event.sport,
      unit: "sessions",
      group: "Oura",
      section: "Oura activities",
      color: peach,
      bars: true,
      total: true,
      values: {},
      note: "Sessions logged by Oura. A zero means no log for this activity on a tracked day.",
    };
    metric.values[event.day] = (metric.values[event.day] ?? 0) + 1;
    types.set(id, metric);
  }
  const activityMetrics = [...types.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const trackedDays = Object.entries(data.ring)
    .filter(
      ([d, row]) =>
        d < today &&
        (row.steps ?? 0) > 0 &&
        row.nonWear != null &&
        row.nonWear < 720 &&
        (row.ringWorkouts ?? 0) === (eventsByDay.get(d) ?? 0),
    )
    .map(([d]) => d);
  for (const metric of activityMetrics) {
    metrics[metric.id] = metric;
    if (!data.sources.oura?.loaded?.includes("Workouts")) continue;
    const first = Object.keys(metric.values).sort()[0];
    for (const day of trackedDays) if (day >= first) metric.values[day] ??= 0;
  }
  const sessions: Record<string, Workout[]> = {};
  const weight = data.settings.weight;
  const training = [
    ["workouts", "Hevy workouts", "sessions"],
    ["volume", "Weight lifted", weight],
    ["training", "Workout duration", "min"],
    ["sets", "Sets", "sets"],
    ["reps", "Reps", "reps"],
  ] as const;
  for (const [id, name, unit] of training)
    metrics[id] = {
      id,
      name,
      unit,
      color: peach,
      group: "Hevy",
      bars: true,
      total: true,
      values: {},
      note:
        id === "volume"
          ? "Positive logged weight × reps, including warm-ups. Bodyweight is excluded."
          : id === "workouts"
            ? "Sessions recorded in Hevy. A zero means no Hevy log, even if another source recorded exercise."
            : undefined,
    };
  for (const item of data.workouts) {
    const day = dayAt(item.start, data.settings.zone);
    activityDates.add(day);
    sessions[day] ??= [];
    sessions[day].push(item);
  }
  // A file imported today may have been exported months ago.
  const sync =
    data.sources.hevy?.connected === false
      ? data.workouts[0]?.start
      : data.sources.hevy?.synced;
  const start = Object.keys(sessions).sort()[0];
  const last = sync ? shift(dayAt(sync, data.settings.zone), -1) : null;
  if (start && last) {
    for (const date of days(start, last))
      for (const [id] of training) metrics[id].values[date] = 0;
  }
  for (const [date, rows] of Object.entries(sessions)) {
    metrics.workouts.values[date] = rows.length;
    metrics.training.values[date] = rows.reduce((n, w) => n + w.minutes, 0);
    metrics.volume.values[date] = convertKg(
      rows.reduce((n, w) => n + w.volume, 0),
      weight,
    );
    metrics.reps.values[date] = rows.reduce((n, w) => n + w.reps, 0);
    metrics.sets.values[date] = rows.reduce((n, w) => n + w.sets, 0);
  }
  const { trained, split } = trainingDays(data, sessions, today);
  const workoutDays: Metric = {
    id: "workoutDays",
    name: "Workout days",
    group: "Training",
    color: peach,
    values: trained,
    unit: "",
    bars: true,
    note: "One per date across Hevy, Oura and explicit Workout or Exercise entries in HabitKit. A day with no log needs tracking coverage. Today stays open until a workout is recorded or the day ends.",
  };
  const strengthSplit: Metric = {
    id: "strengthSplit",
    name: "Lower vs upper body",
    group: "Training",
    values: split,
    unit: "",
    color: peach,
  };
  if (Object.values(trained).includes(1)) metrics.workoutDays = workoutDays;
  for (const id of focusKeys) {
    const [name, unit, color, note] = focusMetrics[id];
    metrics[id] = { id, name, unit, color, note, group: "Focus", values: {} };
  }
  for (const [date, check] of Object.entries(data.focus ?? {})) {
    activityDates.add(date);
    const { reaction, matching, memory } = check;
    const first = readingFor(check, "alertness");
    if (first) metrics.alertness.values[date] = first.alertness;
    if (reaction) {
      metrics.slowRate.values[date] = slowRate(reaction);
      metrics.reaction.values[date] = reaction.reaction;
    }
    if (matching) {
      metrics.matches.values[date] = matching.matches;
      metrics.errors.values[date] = matching.errors;
    }
    if (memory) {
      metrics.digitSpan.values[date] = memory.span;
      metrics.recallAccuracy.values[date] =
        (100 * memory.correct) / memoryRounds;
    }
  }
  metrics.workFocus = {
    id: "workFocus",
    name: "Focus at work",
    unit: "/5",
    color: lilac,
    group: "Focus",
    values: {},
    note: "Your afternoon rating of how sharp you felt during the day’s most demanding work, from 1 (foggy) to 5 (sharp).",
  };
  for (const [date, rating] of Object.entries(data.workRatings ?? {})) {
    activityDates.add(date);
    metrics.workFocus.values[date] = rating.score;
  }
  metrics.mood = {
    id: "mood",
    group: "Mood",
    name: "Daily mood",
    unit: "/5",
    color: mint,
    values: {},
    note: "Your rating from 1 (very low) to 5 (very good). Only recorded days are included.",
  };
  metrics.clarity = {
    id: "clarity",
    group: "Mood",
    name: "Mental clarity",
    unit: "/3",
    color: lilac,
    values: {},
    note: "How you felt on days you checked in. Foggy = 1, normal = 2, sharp = 3.",
  };
  metrics.impact = {
    id: "impact",
    group: "Mood",
    name: "Daily impact",
    unit: "/4",
    color: peach,
    values: {},
    note: "How much symptoms got in the way, from 0 (none) to 4 (unable to do usual tasks).",
  };
  metrics.phq2 = {
    id: "phq2",
    group: "Mood",
    name: "PHQ-2",
    unit: "/6",
    color: lilac,
    values: {},
    note: "Each check covers the previous two weeks. Higher scores mean more frequent symptoms. Compare by check date, without inferring the cause.",
  };
  for (const [day, { entry }] of Object.entries(data.journal ?? {})) {
    activityDates.add(day);
    if (entry.mood != null) metrics.mood.values[day] = entry.mood;
    if (entry.clarity != null) metrics.clarity.values[day] = entry.clarity;
    if (entry.impact != null) metrics.impact.values[day] = entry.impact;
    if (entry.phq) metrics.phq2.values[day] = screenScore(entry.phq);
  }
  const logged = new Set(data.habits.flatMap((h) => Object.keys(h.values)));
  const totals: Metric = {
    id: "logged",
    name: "Habits logged",
    unit: "habits",
    group: "HabitKit",
    bars: true,
    color: mint,
    values: {},
    note: "Number of distinct habits with a positive entry. Days with no entries are left blank.",
  };
  metrics.logged = totals;
  for (const day of logged) {
    activityDates.add(day);
    totals.values[day] = 0;
  }
  for (const h of data.habits) {
    const id = `habit:${h.id}`;
    const values = { ...h.values };
    const dates = Object.keys(values).sort();
    const first = [dates[0], h.start].filter(Boolean).sort()[0];
    const end = h.end ?? (h.archived ? dates.at(-1) : today);
    const skipped = new Set(h.skipped);
    // Other logs on the same date provide some evidence of tracking. Never
    // invent a zero for a date with no HabitKit records or a skipped habit.
    if (first && end)
      for (const d of logged) {
        if (d >= first && d <= end && d < today && !skipped.has(d))
          values[d] ??= 0;
      }
    for (const d of skipped) delete values[d];
    for (const [d, n] of Object.entries(h.values))
      if (n > 0 && !skipped.has(d)) totals.values[d]++;
    metrics[id] = {
      id,
      name: h.name,
      unit: h.unit || "",
      color: sky,
      group: "HabitKit",
      bars: true,
      values,
      note: "Daily logged quantity. Zero can mean other habits were logged that day.",
    };
  }
  const available = Object.values(metrics).filter(
    (m) => Object.keys(m.values).length,
  );
  // The strength comparison uses 0 to denote upper body, not an absence
  // of training. It has no numeric meaning as a line in Trends.
  const exposures = [
    ...(metrics.workoutDays ? [workoutDays] : []),
    ...(Object.keys(split).length ? [strengthSplit] : []),
    metrics.workouts,
    metrics.ringWorkouts,
    ...activityMetrics,
    metrics.sessions,
    ...available.filter((m) => m.id.startsWith("habit:")),
  ].filter((m) => Object.keys(m.values).length);
  const dates = Array.from(activityDates)
    .filter((d) => d <= today)
    .sort();
  return {
    today,
    data,
    metrics,
    exposures,
    sessions,
    available,
    first: dates[0] ?? today,
    latest: dates.at(-1),
    hasRing: Object.keys(data.ring).length > 0,
  };
}
export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[half]
    : (sorted[half - 1] + sorted[half]) / 2;
}

export function mean(values: (number | undefined)[]) {
  const observed = values.filter(
    (v): v is number => v !== undefined && Number.isFinite(v),
  );
  return {
    n: observed.length,
    avg: observed.length
      ? observed.reduce((sum, v) => sum + v, 0) / observed.length
      : undefined,
  };
}
export function baseline(metric: Metric, date: string) {
  return mean(
    days(shift(date, -30), shift(date, -1)).map((d) => metric.values[d]),
  );
}
export function summary(metric: Metric, dates: string[]) {
  const vals = dates.map((d) => metric.values[d]).filter((n) => n != null);
  return {
    ...mean(vals),
    min: vals.length ? Math.min(...vals) : undefined,
    max: vals.length ? Math.max(...vals) : undefined,
  };
}
// A tracked day without a run contributes zero. An unmeasured run should
// never turn into a zero-mile week merely because other days were tracked.
export function trainingTotal(metric: Metric, dates: string[]) {
  let sum = 0,
    n = 0,
    omitted = 0;
  for (const day of dates) {
    omitted += metric.omitted?.[day] ?? 0;
    const value = metric.values[day];
    if (value == null || !Number.isFinite(value)) continue;
    sum += value;
    n++;
  }
  return { value: n && (!omitted || sum > 0) ? sum : undefined, n, omitted };
}
export function missingMeasurement(metric: Metric, count: number) {
  const label =
    metric.unit === "min"
      ? "Time"
      : metric.unit === "kcal"
        ? "Energy"
        : "Distance";
  return `${label} missing for ${count} ${count === 1 ? "session" : "sessions"}`;
}
export type TrendPeriods = Record<
  string,
  { end: string; counts: number[]; partial?: boolean }
>;
// Group each series independently. A week's running distance can share a
// chart with average HRV. Never extend the first or last period past the range.
export function groupTrend(
  dates: string[],
  metrics: Metric[],
  interval: "week" | "month",
) {
  const groups: string[][] = [];
  for (const date of dates) {
    const start =
      interval === "week"
        ? new Date(date).getUTCDay() === 1
        : date.endsWith("-01");
    if (!groups.length || start) groups.push([]);
    groups[groups.length - 1].push(date);
  }
  const series: Metric[] = metrics.map((metric) => ({
    ...metric,
    unit: metric.id === "workoutDays" ? "%" : metric.unit,
    values: {},
    ...(metric.omitted && { omitted: {} }),
  }));
  const periods: TrendPeriods = {};
  const labels = groups.map((group) => {
    const first = group[0];
    const counts = metrics.map((metric, index) => {
      if (metric.total) {
        const { value, n, omitted } = trainingTotal(metric, group);
        const target = series[index];
        if (value != null) target.values[first] = value;
        if (omitted && target.omitted) target.omitted[first] = omitted;
        return n;
      }
      const { avg, n } = mean(group.map((day) => metric.values[day]));
      if (avg != null)
        series[index].values[first] =
          metric.id === "workoutDays" ? avg * 100 : avg;
      return n;
    });
    const end = group[group.length - 1];
    const partial =
      interval === "week"
        ? group.length < 7
        : !first.endsWith("-01") || !shift(end, 1).endsWith("-01");
    periods[first] = { end, counts, ...(partial && { partial }) };
    return first;
  });
  return { dates: labels, series, periods };
}
function dailyGoal(habit: Habit, date: string) {
  return (
    habit.targets?.find((t) => date >= t.start && (!t.end || date <= t.end))
      ?.amount ?? 1
  );
}
function comparisonGroup(
  values: number[],
): ReturnType<typeof mean> & { middle?: [number, number] } {
  const stats = mean(values);
  if (stats.n < 5) return stats;
  values.sort((a, b) => a - b);
  function percentile(fraction: number) {
    const at = fraction * (values.length - 1);
    const index = Math.floor(at);
    return values[index] + (values[index + 1] - values[index]) * (at - index);
  }
  return { ...stats, middle: [percentile(0.25), percentile(0.75)] };
}
// A useful warning for personal data with a few unusually high or low
// readings. Recompute one group at a time, leaving one paired date out.
export function sensitiveToOneDay(
  values: number[],
  avg: number,
  other: number,
) {
  const total = avg * values.length;
  return values.some((value) => {
    const remaining = (total - value) / (values.length - 1);
    return avg > other ? remaining <= other + 1e-8 : remaining >= other - 1e-8;
  });
}
export function compare(
  exposure: Metric,
  outcome: Metric,
  dates: string[],
  lag: 0 | 1,
  today: string,
  goal?: Habit,
) {
  const withLog: number[] = [],
    withoutLog: number[] = [];
  let unknown = 0,
    missing = 0;
  for (const d of dates) {
    if (d >= today) continue;
    const log = exposure.values[d];
    if (log == null) {
      unknown++;
      continue;
    }
    const value = outcome.values[shift(d, lag)];
    if (value == null) {
      missing++;
      continue;
    }
    const positive = goal ? log >= dailyGoal(goal, d) : log > 0;
    (positive ? withLog : withoutLog).push(value);
  }
  return groupDifference(withLog, withoutLog, missing, unknown);
}
export function groupDifference(
  withLog: number[],
  withoutLog: number[],
  missing: number,
  unknown: number,
) {
  const yes = comparisonGroup(withLog),
    no = comparisonGroup(withoutLog);
  const difference =
    yes.avg != null && no.avg != null ? yes.avg - no.avg : undefined;
  const sensitive =
    yes.avg != null &&
    no.avg != null &&
    Math.min(yes.n, no.n) >= 3 &&
    Math.abs(yes.avg - no.avg) > 1e-8 &&
    (sensitiveToOneDay(withLog, yes.avg, no.avg) ||
      sensitiveToOneDay(withoutLog, no.avg, yes.avg));
  return {
    yes,
    no,
    difference,
    missing,
    unknown,
    total: yes.n + no.n,
    ...(sensitive && { sensitive }),
  };
}

// Mood is labelled by the day the person rated, even for a backdated entry.
// Oura's sleep day is the morning the sleep ended. Today's workout log is open.
export function moodPattern(
  model: Model,
  dates: string[],
  factor: "sleep" | "workoutDays",
) {
  const { metrics, today } = model;
  const pairs: { reading: number; mood: number }[] = [];
  let missingMood = 0,
    missingFactor = 0;
  for (const day of dates) {
    if (day >= today) continue;
    const mood = metrics.mood.values[day];
    if (mood == null) {
      missingMood++;
      continue;
    }
    const reading = metrics[factor]?.values[day];
    if (reading == null) {
      missingFactor++;
      continue;
    }
    pairs.push({ mood, reading: Math.round(reading) });
  }
  // Compare like the displayed minute labels. For a median between two
  // whole minutes the upper group starts at the next whole minute.
  const threshold =
    factor === "sleep" && pairs.length
      ? Math.ceil(median(pairs.map((pair) => pair.reading)))
      : 1;
  const yes: number[] = [],
    no: number[] = [];
  for (const pair of pairs)
    (pair.reading >= threshold ? yes : no).push(pair.mood);
  return {
    ...groupDifference(yes, no, missingMood, missingFactor),
    threshold: factor === "sleep" && pairs.length ? threshold : undefined,
  };
}

// Input latency differs by device. Filter archived tests before computing
// any summary or weekly average. Default to the latest method in this range.
export function focusByInput(model: Model, metric: Metric, dates: string[]) {
  const methods = new Map<FocusInput, Metric>();
  if (
    metric.group === "Focus" &&
    metric.id !== "alertness" &&
    metric.id !== "workFocus"
  ) {
    for (const day of dates.toReversed()) {
      const input = readingFor(model.data.focus?.[day], metric.id)?.input;
      if (!input || metric.values[day] == null) continue;
      const subset: Metric = methods.get(input) ?? { ...metric, values: {} };
      subset.values[day] = metric.values[day];
      methods.set(input, subset);
    }
  }
  return Array.from(methods, ([input, metric]) => ({ input, metric }));
}

export function trainingPatterns(model: Model, dates: string[]) {
  // Fixed questions, never ranked by effect size. Prefer the targeted
  // comparison when there are enough upper and lower body days.
  const results = [];
  for (const id of ["sleep", "hrv"]) {
    const outcome = model.metrics[id];
    for (const key of id === "sleep"
      ? ["workoutDays", "strengthSplit"]
      : ["strengthSplit", "workoutDays"]) {
      const exposure = model.exposures.find((m) => m.id === key);
      if (!exposure) continue;
      const { yes, no, difference, sensitive } = compare(
        exposure,
        outcome,
        dates,
        1,
        model.today,
      );
      if (difference == null || Math.min(yes.n, no.n) < 3) continue;
      const overlap =
        yes.middle && no.middle
          ? yes.middle[1] >= no.middle[0] && no.middle[1] >= yes.middle[0]
          : undefined;
      results.push({
        exposure,
        outcome,
        yes,
        no,
        difference,
        overlap,
        sensitive,
      });
      break;
    }
  }
  return results;
}
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export function clockLabel(value: number) {
  const minutes = ((Math.round(value) % 1440) + 1440) % 1440;
  return (
    String(Math.floor(minutes / 60)).padStart(2, "0") +
    ":" +
    String(minutes % 60).padStart(2, "0")
  );
}
export function formatDay(m: Metric, day: string) {
  const value = m.values[day];
  return m.id === "clarity" && value != null
    ? clarityLabels[value - 1]
    : format(m, value);
}

export function clarityCounts(metric: Metric, dates: string[]) {
  const counts = [0, 0, 0];
  for (const day of dates) {
    const rating = metric.values[day];
    if (rating != null) counts[rating - 1]++;
  }
  return clarityLabels.map((label, i) => [label, counts[i]] as const);
}

export function format(
  m: Metric,
  value?: number,
  delta = false,
  short = false,
) {
  if (m.id === "workoutDays" && m.unit !== "%")
    return value == null ? "Unknown" : value ? "Logged" : "No log";
  if (value == null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) < 1e-8) value = 0;
  const sign = delta && value > 0 ? "+" : value < 0 ? "−" : "";
  const n = Math.abs(value);
  if (m.unit === "clock" && !delta) return clockLabel(value);
  if (m.unit === "min" || m.unit === "clock") {
    const minutes = Math.round(n);
    if (minutes === 0) return n > 0 ? `${sign}<1m` : "0m";
    if (minutes < 60) return `${sign + minutes}m`;
    return (
      sign +
      Math.floor(minutes / 60) +
      "h" +
      (minutes % 60 ? ` ${String(minutes % 60).padStart(2, "0")}m` : "")
    );
  }
  const precise =
    m.unit === "°C" ||
    m.unit === "m/s" ||
    m.unit === "mi" ||
    m.unit === "km" ||
    m.id === "mood" ||
    m.id === "clarity" ||
    m.id.startsWith("habit:") ||
    (m.bars && n < 1);
  const count = precise
    ? n.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : number.format(n);
  const unit =
    short || m.unit === "steps" || !m.unit
      ? ""
      : m.unit === "%"
        ? delta
          ? " pp"
          : "%"
        : ["/3", "/5", "/4", "/6"].includes(m.unit)
          ? delta
            ? " pts"
            : m.unit
          : " " +
            (n === 1 && ["sessions", "sets", "reps"].includes(m.unit)
              ? m.unit.slice(0, -1)
              : m.unit);
  return (
    (n > 0 && count === "0"
      ? sign + (precise ? "<0.01" : "<0.1")
      : sign + count) + unit
  );
}
