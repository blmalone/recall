import type { RingActivity } from "./types";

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
