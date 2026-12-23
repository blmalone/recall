import { dayAt, days, shift } from "./calendar";
import {
  convertKg,
  type Daily,
  type Dashboard,
  type Workout,
  type Habit,
} from "./types";

export type Metric = {
  id: string;
  name: string;
  unit: string;
  color: string;
  group: "Oura" | "Hevy" | "HabitKit";
  values: Record<string, number>;
  bars?: boolean;
  note?: string;
};
export const mint = "#81e3c1",
  lilac = "#b6adff",
  peach = "#ffb78b",
  sky = "#84caff",
  pink = "#f39fba";
const labels: Record<keyof Daily, [string, string, string, string?]> = {
  readiness: ["Readiness", "pts", mint],
  sleepScore: ["Sleep score", "pts", lilac],
  activity: ["Activity", "pts", peach],
  sleep: [
    "Sleep duration",
    "min",
    lilac,
    "Time asleep during the longest main sleep, excluding naps.",
  ],
  hrv: ["HRV", "ms", mint, "Average heart rate variability during main sleep."],
  rhr: [
    "Resting heart rate",
    "bpm",
    pink,
    "Lowest overnight heart rate reported by Oura. The app’s five-minute minimum can differ.",
  ],
  steps: ["Steps", "steps", sky],
  stress: ["Stress", "min", peach, "Time in Oura’s high stress zone."],
  restored: ["Restored time", "min", mint],
  deep: ["Deep sleep", "min", lilac],
  light: ["Light sleep", "min", sky],
  rem: ["REM sleep", "min", pink],
  awake: ["Time awake", "min", peach],
  efficiency: ["Sleep efficiency", "%", lilac],
  latency: ["Sleep latency", "min", sky],
  respiration: ["Respiratory rate", "br/min", mint],
  meanHeart: ["Average sleeping HR", "bpm", pink],
  temperature: ["Temperature deviation", "°C", peach],
  activeCalories: ["Active energy", "kcal", peach],
  totalCalories: ["Total energy", "kcal", mint],
  activeMinutes: ["Active time", "min", sky, "Medium and high activity time."],
  sedentary: ["Sedentary time", "min", lilac],
};
export type Model = ReturnType<typeof buildModel>;
export function buildModel(
  data: Dashboard,
  today = dayAt(new Date(), data.settings.zone),
) {
  const metrics: Record<string, Metric> = {};
  const ringKeys = Object.keys(labels) as (keyof Daily)[];
  const activityDates = new Set<string>();
  for (const key of ringKeys) {
    const [name, unit, color, note] = labels[key];
    metrics[key] = {
      id: key,
      name,
      unit,
      color,
      note,
      group: "Oura",
      values: {},
    };
  }
  for (const [day, row] of Object.entries(data.ring)) {
    activityDates.add(day);
    for (const k of ringKeys)
      if (row[k] != null) metrics[k].values[day] = row[k];
  }
  const sessions: Record<string, Workout[]> = {};
  const weight = data.settings.weight;
  const training = [
    ["workouts", "Workouts", "sessions"],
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
      values: {},
      note:
        id === "volume"
          ? "Positive logged weight × reps, including warm-ups. Bodyweight is excluded."
          : undefined,
    };
  for (const item of data.workouts) {
    const day = dayAt(item.start, data.settings.zone);
    activityDates.add(day);
    sessions[day] ??= [];
    sessions[day].push(item);
  }
  const sync = data.sources.hevy?.synced;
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
    const id = "habit:" + h.id;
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
  const dates = Array.from(activityDates)
    .filter((d) => d <= today)
    .sort();
  return {
    today,
    data,
    metrics,
    sessions,
    available,
    first: dates[0] ?? today,
    latest: dates.at(-1),
    hasRing: Object.keys(data.ring).length > 0,
  };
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
export function dailyGoal(habit: Habit, date: string) {
  return (
    habit.targets?.find((t) => date >= t.start && (!t.end || date <= t.end))
      ?.amount ?? 1
  );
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
  const yes = mean(withLog),
    no = mean(withoutLog);
  const difference =
    yes.avg != null && no.avg != null ? yes.avg - no.avg : undefined;
  return { yes, no, difference, missing, unknown, total: yes.n + no.n };
}
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export function format(
  m: Metric,
  value?: number,
  delta = false,
  short = false,
) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) < 1e-8) value = 0;
  const sign = delta && value > 0 ? "+" : value < 0 ? "−" : "";
  const n = Math.abs(value);
  if (m.unit === "min") {
    const minutes = Math.round(n);
    if (minutes === 0) return n > 0 ? sign + "<1m" : "0m";
    if (minutes < 60) return sign + minutes + "m";
    return (
      sign +
      Math.floor(minutes / 60) +
      "h" +
      (minutes % 60 ? " " + String(minutes % 60).padStart(2, "0") + "m" : "")
    );
  }
  const precise = m.id === "temperature" || m.id.startsWith("habit:");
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
        : " " + m.unit;
  return (
    (n > 0 && count === "0"
      ? sign + (precise ? "<0.01" : "<0.1")
      : sign + count) + unit
  );
}
