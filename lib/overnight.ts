import { days, shift } from "./calendar";
import {
  baseline,
  compare,
  focusPattern,
  format,
  moodPattern,
  type Metric,
  type Model,
} from "./metrics";
import type { Fact } from "./brief-facts";
import { similarMornings } from "./brief-pattern";

// These facts only feed the open view. They are never included in a
// request for a brief, even when another source has AI access.
export function overnight(model: Model) {
  const { metrics, today, data } = model;
  const dates = days(shift(today, -30), shift(today, -1));
  const observations = [
    "sleep",
    "deep",
    "hrv",
    "rhr",
    "temperature",
    "respiration",
    "readiness",
    "sleepScore",
    "efficiency",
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
    return [
      {
        summary,
        unusual,
        fact: {
          metric: id,
          label,
          detail,
          reading: {
            value: current,
            n,
            avg: change == null ? undefined : avg,
            unit: metric.unit,
          },
        },
      },
    ];
  });
  if (!observations.length) return;
  const pattern = similarMornings(
    {
      today,
      settings: data.settings,
      journal: data.journal ?? {},
      workRatings: data.workRatings ?? {},
      focus: data.focus ?? {},
    },
    Object.values(metrics).filter((m) => m.group === "Oura"),
  );
  const outliers = observations.filter((o) => o.unusual);
  const main = outliers[0] ?? observations[0];
  // Put simultaneous changes ahead of an older association. Avoid
  // interpreting a cluster of outlying readings as a health condition.
  const next = outliers[1];
  const sleepLink = next ? undefined : related(model);
  const recovery = next ? [] : recoveryLinks(model);
  const pair = sleepLink ?? recovery[0];
  const evidence: Fact[] = [
    main.fact,
    ...(next ? [next.fact] : []),
    ...observations
      .filter((o) => o !== main && o !== next)
      .slice(0, next ? 1 : 2)
      .map((o) => o.fact),
    ...(sleepLink ? [sleepLink.fact] : []),
    ...recovery.map((link) => link.fact),
  ];
  // Keep both matching readings visible even if other signals were
  // more unusual. For ordinary mornings retain the shorter overnight note.
  const conditions = pattern?.morning?.conditions ?? [];
  for (const { metric } of conditions) {
    const reading = observations.find((o) => o.fact.metric === metric)?.fact;
    if (reading && !evidence.includes(reading)) evidence.push(reading);
  }
  return {
    pattern,
    summary: main.summary + ".",
    pair: next ? next.summary + "." : pair?.summary,
    evidence,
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
  return undefined;
}

// Choose yesterday's exposures by tracking coverage before inspecting
// outcomes. This avoids promoting whichever habit has the largest difference.
function recoveryLinks(model: Model): { summary: string; fact: Fact }[] {
  const { metrics, today } = model;
  const yesterday = shift(today, -1);
  const dates = days(shift(today, -90), yesterday);
  const coverage = (metric: Metric) => {
    let yes = 0,
      no = 0;
    for (const day of dates) {
      const v = metric.values[day];
      if (v == null) continue;
      if (v > 0) yes++;
      else no++;
    }
    return Math.min(yes, no);
  };
  const training = [metrics.workoutDays, metrics.workouts].find(
    (m) => m?.values[yesterday] > 0 && coverage(m) >= 7,
  );
  const habits = model.data.habits
    .filter(
      (h) =>
        !h.archived &&
        !h.inverse &&
        !/^(workout|exercise)$/i.test(h.name.trim()),
    )
    .map((h) => metrics["habit:" + h.id])
    .filter((m) => m?.values[yesterday] > 0)
    .map((m) => ({ metric: m, n: coverage(m) }))
    .filter((row) => row.n >= 7)
    .sort((a, b) => b.n - a.n);
  const links: { summary: string; fact: Fact }[] = [];
  for (const factor of [training, habits[0]?.metric]) {
    if (!factor) continue;
    const isHabit = factor.group === "HabitKit";
    const name = isHabit
      ? factor.name.trim().slice(0, 64)
      : factor.id === "workouts"
        ? "Hevy"
        : "Workout";
    // Pair training with HRV and a regular habit with duration. Use the
    // other reading only if the first is absent today.
    const outcome = (
      isHabit ? [metrics.sleep, metrics.hrv] : [metrics.hrv, metrics.sleep]
    ).find((m) => m.values[today] != null);
    if (!outcome) continue;
    const { yes, no, difference, sensitive, total } = compare(
      factor,
      outcome,
      dates,
      1,
      today,
    );
    if (
      sensitive ||
      Math.min(yes.n, no.n) < 7 ||
      difference == null ||
      Math.abs(difference) < 1
    )
      continue;
    const duration = outcome.id === "sleep";
    const delta = duration
      ? Math.round(Math.abs(difference)) +
        " min " +
        (difference > 0 ? "longer" : "shorter")
      : Math.round(Math.abs(difference)) +
        " ms " +
        (difference > 0 ? "higher" : "lower");
    const subject = isHabit
      ? `you logged “${name}”`
      : factor.id === "workouts"
        ? "a Hevy log"
        : "a logged workout";
    const timing = isHabit
      ? "on nights after days when " + subject
      : "after " + subject;
    links.push({
      summary: `${duration ? "Sleep" : "HRV"} averaged ${delta} ${timing}.`,
      fact: {
        metric: outcome.id,
        label:
          name + " and " + (duration ? "sleep that night" : "next-morning HRV"),
        paired: true,
        detail: `90 days · after a log, ${format(outcome, yes.avg)} (${yes.n} mornings) · no log, ${format(outcome, no.avg)} (${no.n} mornings). ${90 - total} unpaired.`,
      },
    });
  }
  return links;
}
