import type { Metric } from "./metrics";
import type { RingActivity, Weight } from "./types";

export function distanceUnit(weight: Weight) {
  return weight === "lb"
    ? { unit: "mi", meters: 1609.344 }
    : { unit: "km", meters: 1000 };
}

// The workout date and local start come from Oura, even when the user
// has travelled. Use absolute timestamps to measure time across DST.
const sources = new Map([
  ["manual", "Manual"],
  ["autodetected", "Auto-detected"],
  ["confirmed", "Confirmed"],
  ["workout_heart_rate", "Heart rate recording"],
  ["live_oura_heart_rate", "Oura heart rate"],
  ["live_third_party_heart_rate", "External heart rate"],
]);
const measure = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;

export function ringActivity(
  row: Record<string, unknown> & { day: string },
): RingActivity {
  const {
    activity,
    start_datetime: start,
    end_datetime: end,
    intensity,
    source,
  } = row;
  const type =
    typeof activity === "string" && /^[a-z][a-z0-9 _/-]{0,63}$/i.test(activity)
      ? activity.replace(/[_ ]+/g, " ").trim().toLowerCase()
      : "";
  const time =
    typeof start === "string"
      ? /[T ]((?:[01]\d|2[0-3]):[0-5]\d)/.exec(start)?.[1]
      : undefined;
  const elapsed =
    typeof start === "string" && typeof end === "string"
      ? (Date.parse(end) - Date.parse(start)) / 1000
      : NaN;
  return {
    day: row.day,
    sport: type ? type.charAt(0).toUpperCase() + type.slice(1) : "Activity",
    time,
    elapsed: elapsed > 0 ? elapsed : undefined,
    effort:
      intensity === "easy" || intensity === "moderate" || intensity === "hard"
        ? intensity
        : undefined,
    source: typeof source === "string" ? sources.get(source) : undefined,
    meters: measure(row.distance),
    kcal: measure(row.calories),
  };
}

// An empty response removes deleted activities. A failed request leaves
// the previous list intact. Never append a second copy of a refreshed week.
export function replaceActivities(
  prior: RingActivity[] | undefined,
  next: RingActivity[] | undefined,
  from: string,
  through: string,
) {
  if (!next) return prior;
  return [
    ...(prior ?? []).filter((a) => a.day < from || a.day > through),
    ...next,
  ].sort(
    (a, b) =>
      b.day.localeCompare(a.day) || (b.time ?? "").localeCompare(a.time ?? ""),
  );
}

// Derive time and distance only for sports selected in Trends. That keeps
// the main picker short and the original session counts intact for Insights.
export function activityMeasures(
  sessions: Metric,
  activities: RingActivity[],
  weight: Weight,
) {
  const options = [{ label: "Sessions", metric: sessions }];
  if (!sessions.id.startsWith("activity:")) return options;
  const rows = activities.filter((row) => row.sport === sessions.name);
  const distance = distanceUnit(weight);
  function add(
    label: string,
    key: "elapsed" | "meters",
    unit: string,
    divisor: number,
  ) {
    if (!rows.some((row) => (row[key] ?? 0) > 0)) return;
    const values: Record<string, number> = {};
    const omitted: Record<string, number> = {};
    for (const [day, count] of Object.entries(sessions.values))
      if (count === 0) values[day] = 0;
    for (const row of rows) {
      const amount = row[key];
      if (amount == null) {
        omitted[row.day] = (omitted[row.day] ?? 0) + 1;
      } else {
        values[row.day] = (values[row.day] ?? 0) + amount / divisor;
      }
    }
    options.push({
      label,
      metric: {
        ...sessions,
        id: sessions.id + ":" + key,
        name: sessions.name + " · " + label,
        unit,
        values,
        omitted,
        note: undefined,
      },
    });
  }
  add("Time", "elapsed", "min", 60);
  add("Distance", "meters", distance.unit, distance.meters);
  return options;
}
