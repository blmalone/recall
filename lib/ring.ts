import { Problem, type Daily, type OuraView, type Ring } from "./types";
import { dayAt } from "./calendar";
import { replaceActivities } from "./activities";
import type { Signal } from "./signals";

type Field = readonly [key: Signal, field: string, divisor?: number];
// Each entry specifies an API field and optional unit conversion. Both API
// responses and personal exports go through this same set of conversions.
const mapping = {
  daily_sleep: [
    ["sleepScore", "score"],
    ["deepScore", "contributors.deep_sleep"],
    ["efficiencyScore", "contributors.efficiency"],
    ["latencyScore", "contributors.latency"],
    ["remScore", "contributors.rem_sleep"],
    ["restfulness", "contributors.restfulness"],
    ["timing", "contributors.timing"],
    ["totalSleepScore", "contributors.total_sleep"],
  ],
  daily_readiness: [
    ["readiness", "score"],
    ["temperature", "temperature_deviation"],
    ["tempTrend", "temperature_trend_deviation"],
    ["activityBalance", "contributors.activity_balance"],
    ["bodyTempScore", "contributors.body_temperature"],
    ["hrvBalance", "contributors.hrv_balance"],
    ["priorDay", "contributors.previous_day_activity"],
    ["priorNight", "contributors.previous_night"],
    ["recoveryIndex", "contributors.recovery_index"],
    ["rhrScore", "contributors.resting_heart_rate"],
    ["sleepBalance", "contributors.sleep_balance"],
    ["regularity", "contributors.sleep_regularity"],
  ],
  daily_activity: [
    ["activity", "score"],
    ["steps", "steps"],
    ["activeCalories", "active_calories"],
    ["totalCalories", "total_calories"],
    ["sedentary", "sedentary_time", 60],
    ["lowMinutes", "low_activity_time", 60],
    ["mediumMinutes", "medium_activity_time", 60],
    ["highMinutes", "high_activity_time", 60],
    ["nonWear", "non_wear_time", 60],
    ["restingTime", "resting_time", 60],
    ["inactivity", "inactivity_alerts"],
    ["walkEquivalent", "equivalent_walking_distance", 1000],
    ["activityTarget", "target_calories"],
    ["targets", "contributors.meet_daily_targets"],
    ["hourlyMovement", "contributors.move_every_hour"],
    ["recoveryTime", "contributors.recovery_time"],
    ["stayActive", "contributors.stay_active"],
    ["frequency", "contributors.training_frequency"],
    ["trainingVolume", "contributors.training_volume"],
  ],
  daily_stress: [
    ["stress", "stress_high", 60],
    ["restored", "recovery_high", 60],
  ],
  daily_resilience: [
    ["sleepRecovery", "contributors.sleep_recovery"],
    ["dayRecovery", "contributors.daytime_recovery"],
    ["stressBalance", "contributors.stress"],
  ],
  daily_spo2: [
    ["oxygen", "spo2_percentage.average"],
    ["breathingDisturbance", "breathing_disturbance_index"],
  ],
  daily_cardiovascular_age: [
    ["vascularAge", "vascular_age"],
    ["pulseWave", "pulse_wave_velocity"],
  ],
  vO2_max: [["vo2", "vo2_max"]],
  sleep: [
    ["sleep", "total_sleep_duration", 60],
    ["hrv", "average_hrv"],
    ["rhr", "lowest_heart_rate"],
    ["meanHeart", "average_heart_rate"],
    ["respiration", "average_breath"],
    ["efficiency", "efficiency"],
    ["deep", "deep_sleep_duration", 60],
    ["rem", "rem_sleep_duration", 60],
    ["light", "light_sleep_duration", 60],
    ["awake", "awake_time", 60],
    ["latency", "latency", 60],
    ["timeInBed", "time_in_bed", 60],
    ["restless", "restless_periods"],
  ],
  workout: [
    ["workoutCalories", "calories"],
    ["workoutDistance", "distance", 1000],
  ],
  session: [],
} as const satisfies Record<string, readonly Field[]>;
export type Endpoint = keyof typeof mapping;
export const endpoints = Object.keys(mapping) as Endpoint[];
export const scopeFor: Record<Endpoint, string> = {
  daily_activity: "daily",
  daily_sleep: "daily",
  daily_readiness: "daily",
  sleep: "daily",
  daily_stress: "stress",
  daily_resilience: "stress",
  daily_spo2: "spo2",
  daily_cardiovascular_age: "heart_health",
  vO2_max: "heart_health",
  workout: "workout",
  session: "session",
};
export const collectionNames: Record<Endpoint | "heartrate", string> = {
  daily_activity: "Activity",
  daily_sleep: "Sleep scores",
  daily_readiness: "Readiness",
  sleep: "Sleep periods",
  daily_stress: "Stress",
  daily_resilience: "Resilience",
  daily_spo2: "Blood oxygen",
  daily_cardiovascular_age: "Heart health",
  vO2_max: "VO₂ max",
  workout: "Workouts",
  session: "Sessions",
  heartrate: "Heart rate",
};
export const endpointFields = (endpoint: Endpoint) => {
  const fields = new Set([
    "day",
    ...mapping[endpoint].map(([, field]) => field.split(".")[0]),
  ]);
  if (endpoint === "sleep")
    for (const key of ["type", "bedtime_start", "bedtime_end"]) fields.add(key);
  if (endpoint === "workout" || endpoint === "session")
    for (const key of ["id", "start_datetime", "end_datetime"]) fields.add(key);
  return [...fields];
};
type Row = Record<string, unknown> & { day: string };
function localTime(time: unknown, evening: boolean) {
  if (typeof time !== "string") return;
  const match = time.match(/[T ]([01]\d|2[0-3]):([0-5]\d)/);
  if (!match) return;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  // Use noon as the seam for bedtimes, so 23:50 and 00:10 average to midnight.
  return evening && minutes >= 720 ? minutes - 1440 : minutes;
}
export function collect(ring: Ring, endpoint: Endpoint, r: Row) {
  const day: Daily = ring[r.day] ?? {};
  const multiple = endpoint === "workout" || endpoint === "session";
  if (endpoint === "sleep") {
    if (
      r.type !== "long_sleep" ||
      typeof r.total_sleep_duration !== "number" ||
      r.total_sleep_duration <= 0 ||
      r.total_sleep_duration / 60 <= (day.sleep ?? 0)
    )
      return;
    // Only a longer main sleep period can replace these measurements.
    for (const [k] of mapping.sleep) delete day[k];
    delete day.bedtime;
    delete day.wakeTime;
    const bed = localTime(r.bedtime_start, true);
    const wake = localTime(r.bedtime_end, false);
    if (bed != null) day.bedtime = bed;
    if (wake != null) day.wakeTime = wake;
  }
  if (multiple) {
    const workout = endpoint === "workout";
    const key = workout ? "ringWorkouts" : "sessions";
    const time = workout ? "workoutMinutes" : "sessionMinutes";
    day[key] = (day[key] ?? 0) + 1;
    const start = Date.parse(String(r.start_datetime ?? "")),
      end = Date.parse(String(r.end_datetime ?? ""));
    if (Number.isFinite(start) && Number.isFinite(end) && end > start)
      day[time] = (day[time] ?? 0) + (end - start) / 60000;
  }
  const fields: readonly Field[] = mapping[endpoint];
  for (const [key, field, divisor = 1] of fields) {
    const [first, child] = field.split(".");
    const raw = r[first];
    const value = child
      ? (raw as Record<string, unknown> | null)?.[child]
      : raw;
    if (value == null) continue;
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new Problem("Unexpected Oura measurement. Sync stopped.", 502);
    day[key] = (multiple ? (day[key] ?? 0) : 0) + value / divisor;
  }
  if (
    endpoint === "daily_activity" &&
    day.mediumMinutes != null &&
    day.highMinutes != null
  )
    day.activeMinutes = day.mediumMinutes + day.highMinutes;
  if (Object.keys(day).length) ring[r.day] = day;
}
export function mergeRing(base: Ring, patch: Ring) {
  const result = { ...base };
  for (const [day, row] of Object.entries(patch))
    result[day] = { ...result[day], ...row };
  return result;
}

// Replace only successfully read collections in a date range. A deleted
// workout should disappear. A failed optional source should keep its last
// good value until the provider responds again.
export function replaceReadings(
  base: Ring,
  patch: Ring,
  start: string,
  end: string,
  loaded: readonly string[],
  pulse: boolean,
) {
  const keys = new Set<Signal>();
  for (const endpoint of endpoints) {
    if (!loaded.includes(collectionNames[endpoint])) continue;
    for (const [key] of mapping[endpoint]) keys.add(key);
    if (endpoint === "daily_activity") keys.add("activeMinutes");
    if (endpoint === "sleep") {
      keys.add("bedtime");
      keys.add("wakeTime");
    }
    if (endpoint === "workout") {
      keys.add("ringWorkouts");
      keys.add("workoutMinutes");
    }
    if (endpoint === "session") {
      keys.add("sessions");
      keys.add("sessionMinutes");
    }
  }
  if (pulse)
    for (const key of [
      "dailyHeart",
      "lowestHeart",
      "peakHeart",
      "awakeHeart",
      "workoutHeart",
    ] as const)
      keys.add(key);
  const values = { ...base };
  for (const [date, daily] of Object.entries(base)) {
    if (date < start || date > end) continue;
    const remaining = { ...daily };
    for (const key of keys) delete remaining[key];
    if (Object.keys(remaining).length) values[date] = remaining;
    else delete values[date];
  }
  return mergeRing(values, patch);
}

// A recent sync covers just one week. A full sync can also be partial when
// an optional collection fails. Never merge data across connections.
export function updateOuraView(
  previous: OuraView | undefined,
  next: OuraView,
  zone: string,
  recent: boolean,
): OuraView {
  if (previous?.revision !== next.revision) return next;
  const through = dayAt(next.synced, zone);
  const view = { ...next };
  if (recent || next.unavailable?.length) {
    view.ring = replaceReadings(
      previous.ring,
      next.ring,
      next.from,
      through,
      next.loaded ?? [],
      next.pulse === "ready",
    );
  }
  if (next.unavailable?.includes(collectionNames.workout))
    view.activities = previous.activities;
  else if (recent && next.activities)
    view.activities = replaceActivities(
      previous.activities,
      next.activities,
      next.from,
      through,
    );
  if (next.pulse && !next.trace) view.trace = previous.trace;
  if (recent) {
    view.from = previous.from;
    view.full = previous.full;
    // A foreground refresh may finish while older samples are still loading.
    if (previous.pulse === "loading" && previous.pulseTo) {
      view.pulse = "loading";
      view.pulseTo = previous.pulseTo;
      view.pulseFrom = previous.pulseFrom;
    }
  }
  return view;
}
