import { days, shift } from "./calendar";
import { mean } from "./metrics";
import { signals, type Signal } from "./signals";
import type { Ring } from "./types";
import type { Fact } from "./brief-facts";

// Oura assigns a night's readings to the morning on which it ends.
// Daytime totals, by contrast, are still in progress on the current date.
const morning = new Set<string>([
  "sleep",
  "hrv",
  "rhr",
  "readiness",
  "sleepScore",
  "meanHeart",
  "deep",
  "rem",
  "light",
  "awake",
  "efficiency",
  "latency",
  "timeInBed",
  "restless",
  "respiration",
  "temperature",
  "tempTrend",
  "oxygen",
  "breathingDisturbance",
  "bedtime",
  "wakeTime",
  "sleepRecovery",
  "activityBalance",
  "bodyTempScore",
  "hrvBalance",
  "priorDay",
  "priorNight",
  "recoveryIndex",
  "rhrScore",
  "sleepBalance",
  "regularity",
  "deepScore",
  "efficiencyScore",
  "latencyScore",
  "remScore",
  "restfulness",
  "timing",
  "totalSleepScore",
]);

export function morningReading(id: string) {
  return morning.has(id);
}

// The short brief has room for these measurements alongside other sources.
// The history planner can also select from the other daily measurements.
const core: Signal[] = [
  "sleep",
  "hrv",
  "rhr",
  "readiness",
  "sleepScore",
  "meanHeart",
  "temperature",
  "respiration",
  "oxygen",
  "deep",
  "rem",
  "efficiency",
  "steps",
  "stress",
  "restored",
  "activeMinutes",
  "activity",
  "workoutMinutes",
];

export function ringTracks(ring: Ring, today: string) {
  const dates = Object.keys(ring)
    .filter((d) => d <= today)
    .sort();
  return signals.flatMap(({ id, name, unit }) => {
    const values: Record<string, number> = {};
    for (const d of dates) {
      if (d === today && !morning.has(id)) continue;
      const value = ring[d][id];
      if (value != null && Number.isFinite(value)) values[d] = value;
    }
    if (!Object.keys(values).length) return [];
    return [
      {
        group: "Oura" as const,
        id,
        name,
        unit: unit === "clock" ? "min from midnight" : unit,
        values,
      },
    ];
  });
}

export function ringFacts(
  tracks: ReturnType<typeof ringTracks>,
  today: string,
): Fact[] {
  const recent = days(shift(today, -7), today).reverse();
  const facts: Fact[] = [];
  for (const id of core) {
    const track = tracks.find((t) => t.id === id);
    if (!track) continue;
    const day = recent.find((d) => track.values[d] != null);
    if (!day) continue;
    const { avg, n } = mean(
      days(shift(day, -30), shift(day, -1)).map((d) => track.values[d]),
    );
    const format = (n: number) =>
      String(Number(n.toFixed(id === "temperature" ? 2 : 1))) +
      (track.unit ? " " + track.unit : "");
    const age = recent.indexOf(day);
    const when =
      age === 0 ? "Today" : age === 1 ? "Yesterday" : age + " days ago";
    const typical =
      avg != null && n >= 5
        ? " · prior 30 days " + format(avg) + " avg (" + n + " days)"
        : "";
    facts.push({
      oura: true,
      metric: id,
      label: track.name,
      through: day,
      reading: {
        value: track.values[day],
        avg: n >= 5 ? avg : undefined,
        n,
        unit: track.unit,
      },
      detail: when + " · " + format(track.values[day]) + typical,
    });
  }
  return facts;
}
