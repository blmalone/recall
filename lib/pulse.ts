import type { Ring, PulseTrace } from "./types";

type Samples = {
  count: number;
  total: number;
  min: number;
  max: number;
  awake: number;
  awakeCount: number;
  training: number;
  trainingCount: number;
};

// API pages and file exports use the same daily summaries. Retain individual
// points only for the requested day in an active view, never in an archive.
export function pulseCollector(traceDay?: string) {
  const days: Record<string, Samples> = {};
  const points: PulseTrace["points"] = [];
  function record(day: string, time: number, bpm: number, source: string) {
    if (bpm <= 0 || !Number.isFinite(bpm) || !Number.isFinite(time)) return;
    if (day === traceDay) points.push([time, bpm]);
    days[day] ??= {
      count: 0,
      total: 0,
      min: bpm,
      max: bpm,
      awake: 0,
      awakeCount: 0,
      training: 0,
      trainingCount: 0,
    };
    const s = days[day];
    s.count++;
    s.total += bpm;
    s.min = Math.min(s.min, bpm);
    s.max = Math.max(s.max, bpm);
    if (source === "awake") {
      s.awake += bpm;
      s.awakeCount++;
    }
    if (source === "workout") {
      s.training += bpm;
      s.trainingCount++;
    }
  }
  function finish() {
    const ring: Ring = {};
    for (const [date, s] of Object.entries(days)) {
      ring[date] = {
        dailyHeart: s.total / s.count,
        lowestHeart: s.min,
        peakHeart: s.max,
        ...(s.awakeCount ? { awakeHeart: s.awake / s.awakeCount } : {}),
        ...(s.trainingCount
          ? { workoutHeart: s.training / s.trainingCount }
          : {}),
      };
    }
    const trace = traceDay
      ? { day: traceDay, points: points.sort(([a], [b]) => a - b) }
      : undefined;
    return { ring, trace };
  }
  return { record, finish };
}
