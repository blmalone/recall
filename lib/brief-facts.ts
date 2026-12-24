import { dayAt, days, shift } from "./calendar";
import { groupDifference, mean } from "./metrics";
import type { Habit, Ring, Workout } from "./types";
import { ringFacts, ringTracks } from "./brief-oura";
import { checkHistory } from "./brief-history";

// The 90-day summary uses only these fields. In particular,
// combined workout-day totals can include Oura and are never used here.
export type BriefInput = {
  today: string;
  zone: string;
  hevyThrough?: string;
  workouts: Pick<Workout, "start" | "minutes" | "sets">[];
  habits: Pick<Habit, "values" | "skipped">[];
  mood: Record<string, number>;
  work: Record<string, number>;
  tests: {
    day: string;
    input: string;
    alertness: number;
    reaction: number | null;
    matches: number | null;
    digit_span: number | null;
  }[];
};
export type Fact = {
  oura?: boolean;
  metric: string;
  label: string;
  detail: string;
  paired?: boolean;
  /** No exact match exists in the daily chart picker. */
  standalone?: boolean;
  period?: "30" | "90" | "365" | "all";
  through?: string;
  // Only overlay measurements recorded against the same calendar date.
  overlay?: string;
};
type Series = Record<string, number>;
const round = (n: number) => Math.round(n * 10) / 10;

export function briefFacts(input: BriefInput, ring?: Ring): Fact[] {
  const { today, zone, mood, work } = input;
  const recent = days(shift(today, -7), shift(today, -1));
  const previous = days(shift(today, -14), shift(today, -8));
  const history = days(shift(today, -90), shift(today, -1));
  const latest = [...recent, today].reverse();
  const when = (day: string) =>
    day === today
      ? "Today"
      : day === recent[6]
        ? "Yesterday"
        : latest.indexOf(day) + " days ago,";
  const facts: Fact[] = [];
  const habitCounts: Series = {};
  for (const habit of input.habits) {
    const skipped = new Set(habit.skipped);
    for (const [day, n] of Object.entries(habit.values)) {
      if (day > today || day < history[0] || skipped.has(day)) continue;
      habitCounts[day] ??= 0;
      if (n > 0) habitCounts[day]++;
    }
  }

  const training: Record<string, { minutes: number; sets: number }> = {};
  for (const w of input.workouts) {
    const day = dayAt(w.start, zone);
    if (day > today) continue;
    training[day] ??= { minutes: 0, sets: 0 };
    training[day].minutes += w.minutes;
    training[day].sets += w.sets;
  }
  const logged = Object.keys(training).sort();
  const first = logged[0];
  const through = input.hevyThrough ?? logged.at(-1);
  const covered = (d: string) =>
    !!training[d] || (!!first && !!through && d >= first && d <= through);

  // Compare each test only with attempts using the same input method.
  const reaction: Series = {},
    matches: Series = {},
    span: Series = {},
    alert: Series = {};
  for (const key of ["reaction", "matches", "digit_span"] as const) {
    const series =
      key === "reaction" ? reaction : key === "matches" ? matches : span;
    const entries = input.tests.filter((t) => t[key] != null && t.day <= today);
    const method = entries.at(-1)?.input;
    for (const t of entries) {
      const value = t[key];
      if (t.input === method && value != null) series[t.day] = value;
    }
  }
  for (const t of input.tests) alert[t.day] ??= t.alertness;

  for (const [metric, label, unit, values] of [
    ["reaction", "Reaction time", " ms", reaction],
    ["matches", "Correct symbol matches", "", matches],
    ["digitSpan", "Reverse digit span", " digits", span],
    ["alertness", "Felt alertness", "/5", alert],
    ["workFocus", "Focus at work", "/5", work],
    ["mood", "Mood", "/5", mood],
    ["logged", "Habits logged", "", habitCounts],
  ] as const) {
    const current = latest.find((d) => values[d] != null);
    if (current) {
      const value = values[current];
      const base = mean(
        days(shift(current, -30), shift(current, -1)).map((d) => values[d]),
      );
      const typical =
        base.n >= 5 && base.avg != null
          ? ` · prior 30 days ${round(base.avg)}${unit} avg (${base.n} days)`
          : "";
      facts.push({
        metric,
        label,
        detail: `${when(current)} ${value}${unit}${typical}`,
      });
    }
    const week = mean(recent.map((d) => values[d]));
    const prior = mean(previous.map((d) => values[d]));
    if (week.n >= 3 && prior.n >= 3 && week.avg != null && prior.avg != null) {
      facts.push({
        metric,
        label,
        detail: `Last 7 completed days ${round(week.avg)}${unit} avg (${week.n} days) · week before ${round(prior.avg)}${unit} (${prior.n} days)`,
      });
    }
  }

  const session = latest.find((d) => training[d]);
  if (session)
    facts.push({
      metric: "training",
      label: "Hevy",
      detail: `${when(session)} ${Math.round(training[session].minutes)} min · ${training[session].sets} sets logged`,
    });
  const sums = (dates: string[]) => {
    const rows = dates.flatMap((d) => (training[d] ? [training[d]] : []));
    return `${rows.length} workout ${rows.length === 1 ? "day" : "days"}, ${Math.round(rows.reduce((s, r) => s + r.minutes, 0))} min, ${rows.reduce((s, r) => s + r.sets, 0)} sets`;
  };
  if (recent.some((d) => training[d]) && recent.every(covered)) {
    facts.push({
      metric: "workouts",
      label: "Hevy logs",
      detail:
        `Last 7 completed days · ${sums(recent)}` +
        (previous.every(covered) ? `. Week before · ${sums(previous)}` : ""),
    });
  }

  // Preselected comparisons only. Missing outcomes never enter a denominator.
  // Skip differences that can flip direction when a single date is removed.
  // Use the rating taken with the reaction test, which can differ from the
  // first rating of the day. Don't mix touch, mouse and keyboard readings.
  if (latest.some((d) => reaction[d] != null)) {
    const high: number[] = [],
      lower: number[] = [];
    for (const t of input.tests) {
      if (
        t.day <= history[0] ||
        t.day > today ||
        t.reaction == null ||
        reaction[t.day] == null
      )
        continue;
      (t.alertness >= 4 ? high : lower).push(t.reaction);
    }
    const { yes, no, sensitive } = groupDifference(high, lower, 0, 0);
    if (
      !sensitive &&
      Math.min(yes.n, no.n) >= 7 &&
      yes.avg != null &&
      no.avg != null
    ) {
      facts.push({
        metric: "reaction",
        label: "Alertness and reaction time",
        paired: true,
        detail: `90 days · felt alert (4–5/5) ${Math.round(yes.avg)} ms avg (${yes.n} days) · rated 1–3/5 ${Math.round(no.avg)} ms (${no.n} days). Same input method.`,
      });
    }
  }
  if (session) {
    for (const [metric, label, unit, values] of [
      ["workFocus", "Focus at work", "/5", work],
      ["reaction", "Reaction time", " ms", reaction],
      ["mood", "Mood", "/5", mood],
    ] as const) {
      const yes: number[] = [],
        no: number[] = [];
      for (const d of history) {
        const next = values[shift(d, 1)];
        if (covered(d) && next != null) (training[d] ? yes : no).push(next);
      }
      const result = groupDifference(yes, no, 0, 0);
      if (
        Math.min(yes.length, no.length) < 7 ||
        result.sensitive ||
        result.yes.avg == null ||
        result.no.avg == null
      )
        continue;
      facts.push({
        metric,
        label: label + " the next day",
        paired: true,
        detail: `90 days · after a Hevy log ${round(result.yes.avg)}${unit} avg (${yes.length} days) · no Hevy log ${round(result.no.avg)}${unit} (${no.length} days). ${90 - result.total} dates unpaired.`,
      });
    }
  }
  if (ring) {
    const tracks = ringTracks(ring, today);
    const readings = ringFacts(tracks, today);
    if (readings.length) {
      facts.push(...readings);
      const hrv = tracks.find((t) => t.id === "hrv");
      const sleep = tracks.find((t) => t.id === "sleep");
      if (hrv && session) {
        const logs = Object.fromEntries(
          history.filter(covered).map((d) => [d, training[d] ? 1 : 0]),
        );
        const fact = checkHistory(
          [
            {
              group: "Hevy",
              id: "workouts",
              name: "Hevy log",
              unit: "sessions",
              values: logs,
            },
            hrv,
          ],
          today,
          { factor: 0, outcome: 1, lag: 1, split: "logged", window: "90" },
        );
        if (fact) facts.push(fact);
      }
      if (sleep) {
        for (const outcome of [
          {
            group: "Focus",
            id: "reaction",
            name: "Reaction time",
            unit: "ms",
            values: reaction,
          },
          { group: "Mood", id: "mood", name: "Mood", unit: "/5", values: mood },
        ] as const) {
          const fact = checkHistory([sleep, outcome], today, {
            factor: 0,
            outcome: 1,
            lag: 0,
            split: "median",
            window: "90",
          });
          if (fact) facts.push(fact);
        }
      }
    }
  }
  return facts;
}

export function summarySources(facts: Fact[]) {
  const groups = new Set<string>();
  for (const fact of facts) {
    if (fact.oura) groups.add("Oura");
    else if (fact.metric === "logged") groups.add("HabitKit");
    else if (fact.metric === "mood") groups.add("Mood");
    else if (["training", "workouts"].includes(fact.metric)) groups.add("Hevy");
    else groups.add("Focus");
  }
  return [...groups];
}
