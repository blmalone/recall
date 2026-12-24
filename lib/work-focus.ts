import { dayAt, fromNoon, shift } from "./calendar";
import { median, readingFor } from "./focus";
import { groupDifference, mean, type Model } from "./metrics";

// Use the same, preselected comparisons every time. A positive difference
// always means higher work ratings in the group named on screen.
const factors = [
  ["slowRate", "Fewer slow or missed cues"],
  ["reaction", "Faster reactions"],
  ["alertness", "Higher felt alertness"],
  ["matches", "More correct matches"],
  ["digitSpan", "Longer digit span"],
  ["sleep", "Longer sleep"],
  ["hrv", "Higher HRV"],
  ["readiness", "Higher readiness"],
  ["workoutDays", "A workout the day before"],
] as const;

type Pair = { day: string; value: number; score: number };

function split(pairs: Pair[], id: string) {
  const lower = id === "slowRate" || id === "reaction";
  const threshold =
    id === "workoutDays" ? 1 : median(pairs.map((p) => p.value));
  const inGroup = (value: number) =>
    lower ? value <= threshold : value >= threshold;
  const yes: number[] = [],
    no: number[] = [];
  for (const pair of pairs) (inGroup(pair.value) ? yes : no).push(pair.score);
  return { yes, no, threshold, lower, inGroup };
}

// Replay the rating dates in order. A day's estimate may see that day's
// morning signal, but only scores and thresholds from earlier dates.
function estimateErrors(pairs: Pair[], id: string) {
  const errors = new Map<string, number>();
  for (let i = 10; i < pairs.length; i++) {
    const prior = pairs.slice(Math.max(0, i - 30), i);
    const { yes, no, inGroup } = split(prior, id);
    if (Math.min(yes.length, no.length) < 5) continue;
    const { day, value, score } = pairs[i];
    const estimate = mean(inGroup(value) ? yes : no).avg;
    if (estimate != null) errors.set(day, Math.abs(estimate - score));
  }
  return errors;
}

export function workPatterns(model: Model, activityDates: string[]) {
  const { metrics, data, today } = model;
  const { zone } = data.settings;
  // The Insights filter ends yesterday. A Monday workout belongs to
  // Tuesday's sleep, morning check and afternoon rating.
  const dates = activityDates
    .map((day) => shift(day, 1))
    .filter((day) => day <= today && metrics.workFocus.values[day] != null);
  const rows = factors.flatMap(([id, label]) => {
    const metric = metrics[id];
    if (!metric) return [];
    // Filter on this test's own completion time and input. A late test
    // never removes a morning result from another activity.
    const mornings =
      metric.group === "Focus"
        ? dates.flatMap((day) => {
            const result = readingFor(data.focus?.[day], id);
            const rating = data.workRatings?.[day];
            return result &&
              rating &&
              dayAt(result.recorded, zone) === day &&
              !fromNoon(result.recorded, zone) &&
              Date.parse(result.recorded) < Date.parse(rating.recorded)
              ? [{ day, input: result.input }]
              : [];
          })
        : [];
    const input = mornings.at(-1)?.input;
    const comparable =
      metric.group === "Focus"
        ? mornings.filter((m) => m.input === input).map((m) => m.day)
        : dates;
    const pairs: Pair[] = [];
    for (const day of comparable) {
      const value = metric.values[id === "workoutDays" ? shift(day, -1) : day];
      if (value != null)
        pairs.push({ day, value, score: metrics.workFocus.values[day] });
    }
    if (!pairs.length) return [];
    const { yes, no, threshold, lower } = split(pairs, id);
    return [
      {
        id,
        label,
        input,
        metric,
        threshold,
        lower,
        ...groupDifference(yes, no, dates.length - pairs.length, 0),
        errors: estimateErrors(pairs, id),
      },
    ];
  });
  // Score candidates against the same later dates. An easy subset of
  // days must not make a sparsely recorded signal look more useful.
  const eligible = rows.filter((r) => r.errors.size >= 10);
  function evaluate() {
    if (!eligible.length) return;
    const indices = dates.flatMap((day, index) =>
      eligible.every((row) => row.errors.has(day)) ? [index] : [],
    );
    if (indices.length < 10) return;
    const scores = metrics.workFocus.values;
    const ordinary = mean(
      indices.map((i) => {
        const usual = mean(
          dates.slice(Math.max(0, i - 30), i).map((d) => scores[d]),
        ).avg;
        return usual == null ? undefined : Math.abs(usual - scores[dates[i]]);
      }),
    ).avg;
    if (ordinary == null) return;
    const ranked = eligible
      .flatMap((row) => {
        const error = mean(indices.map((i) => row.errors.get(dates[i]))).avg;
        return error == null
          ? []
          : [
              {
                id: row.id,
                name:
                  row.id === "workoutDays"
                    ? "Previous-day workouts"
                    : row.id === "slowRate"
                      ? "Slow or missed cues"
                      : row.metric.name,
                error,
              },
            ];
      })
      .sort((a, b) => a.error - b.error);
    return ranked.length ? { n: indices.length, ordinary, ranked } : undefined;
  }
  return {
    total: dates.length,
    average: mean(dates.map((d) => metrics.workFocus.values[d])).avg,
    rows,
    test: evaluate(),
  };
}
