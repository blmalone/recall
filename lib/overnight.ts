import { days, shift } from "./calendar";
import {
  baseline,
  compare,
  focusPattern,
  format,
  moodPattern,
  type Model,
} from "./metrics";
import type { Fact } from "./brief-facts";

// Rendered in the browser. No ring data or comparison derived from it
// is included in the model input, the refresh request or the saved brief.
export function overnight(model: Model) {
  const { metrics, today } = model;
  const dates = days(shift(today, -30), shift(today, -1));
  const observations = [
    "sleep",
    "hrv",
    "rhr",
    "temperature",
    "respiration",
    "readiness",
  ].flatMap((id) => {
    const metric = metrics[id];
    const current = metric.values[today];
    if (current == null) return [];
    const { n, avg } = baseline(metric, today);
    const prior = dates
      .map((day) => metric.values[day])
      .filter((v) => v != null);
    const unusual =
      n >= 14 &&
      Math.max(
        prior.filter((v) => v < current).length,
        prior.filter((v) => v > current).length,
      ) >=
        n * 0.9;
    const change = avg != null && n >= 7 ? current - avg : undefined;
    const value = format(metric, current);
    const label = metric.name;
    const detail =
      value +
      (change != null
        ? ` · 30-day avg ${format(metric, avg)} (${n} days)`
        : " · Building your baseline");
    const sleeping = id === "sleep";
    let summary = sleeping ? `You slept ${value}` : `${label} was ${value}`;
    if (change != null) {
      const size = format(metric, Math.abs(change));
      const direction = sleeping
        ? change > 0
          ? "more than"
          : "less than"
        : change > 0
          ? "above"
          : "below";
      summary +=
        format(metric, avg) === value || Math.abs(change) < 0.01
          ? ", near your average"
          : `, ${size} ${direction} your average`;
    }
    return [{ summary, unusual, fact: { metric: id, label, detail } }];
  });
  if (!observations.length) return;
  const outliers = observations.filter((o) => o.unusual);
  const main = outliers[0] ?? observations[0];
  // Put simultaneous changes ahead of an older association. Avoid
  // interpreting a cluster of outlying readings as a health condition.
  const next = outliers[1];
  const pair = next ? undefined : related(model);
  return {
    summary: main.summary + ".",
    pair: next ? next.summary + "." : pair?.summary,
    evidence: [
      main.fact,
      ...(next ? [next.fact] : []),
      ...observations
        .filter((o) => o !== main && o !== next)
        .slice(0, next ? 1 : 2)
        .map((o) => o.fact),
      ...(pair ? [pair.fact] : []),
    ],
  };
}

function related(model: Model): { summary: string; fact: Fact } | undefined {
  const { today, metrics } = model;
  const dates = days(shift(today, -90), shift(today, -1));
  const enough = ({ yes, no, sensitive }: ReturnType<typeof compare>) =>
    !sensitive && Math.min(yes.n, no.n) >= 7;
  // Fixed order prevents picking whichever of many measures has the
  // biggest difference. All group counts refer to paired days only.
  const reaction = focusPattern(model, dates, metrics.sleep, metrics.reaction);
  const sleep = (n: number) => format(metrics.sleep, n);
  const lastNight = metrics.sleep.values[today];
  if (
    lastNight != null &&
    enough(reaction) &&
    reaction.threshold != null &&
    reaction.difference != null &&
    Math.abs(reaction.difference) >= 1
  ) {
    const { yes, no, threshold, difference } = reaction;
    const cut = sleep(Math.ceil(threshold));
    const longer = lastNight >= threshold;
    const change = longer ? difference : -difference;
    return {
      summary: `Your reactions averaged ${Math.round(Math.abs(change))} ms ${change < 0 ? "faster" : "slower"} after ${longer ? "at least" : "less than"} ${cut} of sleep.`,
      fact: {
        metric: "reaction",
        overlay: "sleep",
        label: "Sleep and reaction time",
        paired: true,
        detail: `90 days · ${cut} or more, ${format(metrics.reaction, yes.avg)} (${yes.n} days) · less, ${format(metrics.reaction, no.avg)} (${no.n} days). Same input method.`,
      },
    };
  }
  const mood = moodPattern(model, dates, "sleep");
  if (
    lastNight != null &&
    enough(mood) &&
    mood.threshold != null &&
    mood.difference != null &&
    Math.abs(mood.difference) >= 0.1
  ) {
    const { yes, no, threshold, difference } = mood;
    const cut = sleep(threshold);
    const longer = Math.round(lastNight) >= threshold;
    const change = longer ? difference : -difference;
    return {
      summary: `Mood averaged ${Math.abs(change).toFixed(1)} points ${change > 0 ? "higher" : "lower"} after ${longer ? "at least" : "less than"} ${cut} of sleep.`,
      fact: {
        metric: "mood",
        overlay: "sleep",
        label: "Sleep and mood",
        paired: true,
        detail: `90 days · ${cut} or more, ${format(metrics.mood, yes.avg)} (${yes.n} days) · less, ${format(metrics.mood, no.avg)} (${no.n} days).`,
      },
    };
  }
  const hrv = compare(metrics.workouts, metrics.hrv, dates, 1, today);
  if (
    metrics.hrv.values[today] != null &&
    enough(hrv) &&
    hrv.difference != null &&
    Math.abs(hrv.difference) >= 1
  ) {
    const { yes, no, difference } = hrv;
    return {
      summary: `HRV averaged ${Math.round(Math.abs(difference))} ms ${difference > 0 ? "higher" : "lower"} on mornings after a Hevy log.`,
      fact: {
        metric: "hrv",
        label: "Hevy and next-morning HRV",
        paired: true,
        detail: `90 days · after a log, ${format(metrics.hrv, yes.avg)} (${yes.n} mornings) · no log, ${format(metrics.hrv, no.avg)} (${no.n} mornings).`,
      },
    };
  }
}
