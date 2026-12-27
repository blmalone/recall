import { createHash } from "node:crypto";
import { z } from "zod";
import { dayAt, days, shift } from "./calendar";
import type { Fact } from "./brief-facts";
import { morningReading, ringFacts, ringTracks } from "./brief-oura";
import { discoveries, discoveryFact } from "./discoveries";
import {
  clarityBedtimes,
  compareGroups,
  similarMornings,
} from "./brief-pattern";
import { readingFor, type FocusCheck, type WorkRating } from "./focus";
import type { Journal, JournalEntry } from "./journal";
import { buildModel, mean, median, type Metric } from "./metrics";
import type { Habit, Ring, Settings, WorkoutDetail } from "./types";

// No general-purpose query language, external tools or access to a database.
// The planner may reference only numbered series in this account's snapshot.
export const planner = z.strictObject({
  checks: z
    .array(
      z.strictObject({
        factor: z.int().min(0).max(512),
        outcome: z.int().min(0).max(512),
        lag: z.int().min(0).max(7),
        window: z.enum(["30", "90", "365", "all"]),
        split: z.enum(["logged", "median"]),
      }),
    )
    .max(8),
  daysAgo: z.array(z.int().min(0).max(40000)).max(3),
});
export type HistoryPlan = z.infer<typeof planner>;
// A weekly plan contains comparison definitions only. A catalog's numbered
// slots can change every day, so never persist a slot without its identity.
export type WeeklyPlan = {
  day: string;
  metrics: string;
  checks: (Omit<HistoryPlan["checks"][number], "factor" | "outcome"> & {
    factor: string;
    outcome: string;
  })[];
};

export function saveQuestions(
  history: History,
  plan: HistoryPlan,
  day: string,
): WeeklyPlan {
  const { keys, metrics } = history;
  return {
    day,
    metrics,
    checks: plan.checks.flatMap(({ factor, outcome, ...check }) =>
      keys[factor] && keys[outcome]
        ? [{ ...check, factor: keys[factor], outcome: keys[outcome] }]
        : [],
    ),
  };
}

export function reuseQuestions(
  history: History,
  saved: WeeklyPlan | undefined,
  day: string,
): HistoryPlan | undefined {
  if (
    !saved ||
    saved.day > day ||
    saved.day <= shift(day, -7) ||
    saved.metrics !== history.metrics
  )
    return;
  const { keys, catalog } = history;
  const positions = new Map(keys.map((key, i) => [key, i]));
  if (positions.size !== keys.length) return;
  const checks: HistoryPlan["checks"] = [];
  for (const check of saved.checks) {
    const factor = positions.get(check.factor);
    const outcome = positions.get(check.outcome);
    if (factor == null || outcome == null) return;
    checks.push({ ...check, factor, outcome });
  }
  // A question stays relevant for a week. Its example days must be fresh.
  const daysAgo = [...new Set([0, 1, catalog.latestSessionDaysAgo[0]])].filter(
    (age) => age >= 0 && age <= 7,
  );
  return { checks, daysAgo };
}
export type HistoryInput = {
  today: string;
  settings: Settings;
  workouts: WorkoutDetail[];
  connected: boolean;
  synced: string | null;
  habits: Habit[];
  focus: Record<string, FocusCheck>;
  workRatings: Record<string, WorkRating>;
  journal: Journal;
  includeDetails: boolean;
};
export type Track = Pick<
  Metric,
  "id" | "name" | "unit" | "values" | "group"
> & {
  method?: string;
  alertness?: Record<string, number | undefined>;
  // Some tracks, like individual exercises, have no matching daily chart.
  standalone?: boolean;
};
const round = (n: number) => Number(n.toFixed(2));
function value(s: Track, n: number) {
  const singular =
    Math.abs(round(n)) === 1 &&
    ["sets", "reps", "sessions", "habits", "digits"].includes(s.unit);
  const unit = singular ? s.unit.slice(0, -1) : s.unit;
  return String(round(n)) + (unit && !unit.startsWith("/") ? " " : "") + unit;
}
const ago = (today: string, day: string) =>
  Math.round((Date.parse(today) - Date.parse(day)) / 86400000);
const when = (n: number) =>
  n === 0 ? "Today" : n === 1 ? "Yesterday" : `${n} days ago`;
function label(s: string, length = 60) {
  return s
    .replace(/https?:\/\/\S+|\S+@\S+|\b(?:sk-|key-)[\w-]{12,}/gi, "[redacted]")
    .replace(/[\p{Cc}\p{Cf}<>]+/gu, " ")
    .trim()
    .slice(0, length);
}

function tracksFor(source: HistoryInput) {
  const {
    today,
    settings,
    habits,
    workouts,
    focus,
    workRatings,
    includeDetails,
  } = source;
  const journal: Journal = {};
  for (const [day, row] of Object.entries(source.journal)) {
    if (
      day <= today &&
      (includeDetails || row.entry.mood != null || row.entry.clarity != null)
    )
      journal[day] = {
        ...row,
        entry: includeDetails
          ? row.entry
          : { mood: row.entry.mood, clarity: row.entry.clarity },
      };
  }
  const { available } = buildModel(
    {
      email: "",
      secureSetup: false,
      ring: {},
      settings,
      habits,
      workouts,
      focus,
      workRatings,
      journal,
      sources: {
        hevy: {
          connected: source.connected,
          synced: source.synced,
          revision: "",
        },
      },
    },
    today,
  );
  const tracks: Track[] = [];
  for (const { group, id, name, unit, values } of available) {
    if (!["Hevy", "HabitKit", "Mood", "Focus"].includes(group)) continue;
    if (
      group === "Mood" &&
      id !== "mood" &&
      id !== "clarity" &&
      !includeDetails
    )
      continue;
    const dates = Object.keys(values)
      .filter((day) => day <= today)
      .sort();
    const last = dates.at(-1);
    if (!last) continue;
    const method =
      group === "Focus" && id !== "alertness"
        ? readingFor(focus[last], id)?.input
        : undefined;
    const observed = dates.filter(
      (day) => !method || readingFor(focus[day], id)?.input === method,
    );
    tracks.push({
      id,
      group,
      name: label(name),
      unit: label(unit, 14),
      method,
      alertness: method
        ? Object.fromEntries(
            observed.map((day) => [day, readingFor(focus[day], id)?.alertness]),
          )
        : undefined,
      values: Object.fromEntries(observed.map((day) => [day, values[day]])),
    });
  }
  // Exercises count non-warmup sets. Missing dates are never filled in
  // unless the person actually logged a Hevy session on that date.
  const exercises = new Map<string, Track>();
  const sessions = new Map<string, WorkoutDetail[]>();
  for (const workout of workouts) {
    const day = dayAt(workout.start, settings.zone);
    if (day > today) continue;
    const group = sessions.get(day) ?? [];
    group.push(workout);
    sessions.set(day, group);
    for (const exercise of workout.detail) {
      const name = label(exercise.name);
      const sets = exercise.sets.filter((set) => set.type !== "warmup").length;
      if (!name || !sets) continue;
      const key = exercise.name.trim().toLowerCase();
      const track: Track = exercises.get(key) ?? {
        id: "sets",
        group: "Hevy",
        name: `${name} working sets`,
        unit: "sets",
        values: {},
        standalone: true,
      };
      track.values[day] = (track.values[day] ?? 0) + sets;
      exercises.set(key, track);
    }
  }
  for (const track of exercises.values()) {
    for (const day of sessions.keys()) track.values[day] ??= 0;
    tracks.push(track);
  }
  return { tracks, journal, sessions };
}

function describe(track: Track, today: string) {
  const { id, name, group, unit, method, values } = track;
  const recorded = Object.keys(values).sort();
  const rows =
    group === "Hevy" ? recorded.filter((day) => values[day] > 0) : recorded;
  const last = rows.at(-1);
  if (!last) return;
  const previous = mean(
    days(shift(last, -30), shift(last, -1)).map((day) =>
      group === "Hevy" && !values[day] ? undefined : values[day],
    ),
  );
  const typical =
    previous.n >= 5 && previous.avg != null
      ? " · prior 30 days " +
        value(track, previous.avg) +
        " avg (" +
        previous.n +
        (group === "Hevy" ? " logged days)" : " days)")
      : "";
  const age = ago(today, last);
  const fact: Fact = {
    metric: id,
    label: name,
    detail:
      when(age) +
      " · " +
      value(track, values[last]) +
      typical +
      (method ? ` · ${method}` : ""),
    through: last,
    standalone: track.standalone,
    reading: {
      value: values[last],
      avg: previous.n >= 5 ? previous.avg : undefined,
      n: previous.n,
      unit,
      method,
    },
  };
  return {
    age,
    fact,
    summary: [
      group,
      name,
      unit,
      recorded.length,
      ago(today, recorded[0]),
      age,
      round(values[last]),
      previous.n >= 5 && previous.avg != null ? round(previous.avg) : null,
      method ?? null,
    ],
  };
}

// Align the outcome to a later calendar day, never a later array position.
// Omit sparse comparisons and ones that depend on a single outlier.
export function checkHistory(
  tracks: Track[],
  today: string,
  query: HistoryPlan["checks"][number],
): Fact | undefined {
  const { factor, outcome, lag, window, split } = query;
  const a = tracks[factor],
    b = tracks[outcome];
  if (
    !a ||
    !b ||
    a === b ||
    !Number.isInteger(lag) ||
    lag < 0 ||
    lag > 7 ||
    (a.group === "Hevy" && b.group === "Hevy" && !lag) ||
    (a.group === "Oura" && b.group === "Oura" && !lag) ||
    (a.group === "Oura" && split === "logged") ||
    (split === "logged" && !["Hevy", "HabitKit"].includes(a.group)) ||
    (!lag && b.group === "Oura" && morningReading(b.id)) ||
    (a.group === "HabitKit" &&
      b.group === "HabitKit" &&
      !lag &&
      (a.id === "logged" || b.id === "logged")) ||
    a.id === "phq2" ||
    b.id === "phq2"
  )
    return;
  // Stop at the most recent factor day with a possible outcome.
  const cumulative = b.group === "Hevy" || b.group === "HabitKit";
  const end = shift(today, -Math.max(1, lag + (cumulative ? 1 : 0)));
  const first = Object.keys(a.values).sort()[0];
  if (!first) return;
  const start = window === "all" ? first : shift(end, 1 - Number(window));
  const range = days(start, end);
  const pairs: { x: number; y: number }[] = [];
  for (const day of range) {
    // An alertness rating belongs to its own test, which may be later than
    // the first test that day. Daily totals are unfinished until midnight.
    const x =
        !lag && a.id === "alertness" && b.alertness
          ? b.alertness[day]
          : a.values[day],
      y =
        !lag && b.id === "alertness" && a.alertness
          ? a.alertness[day]
          : b.values[shift(day, lag)];
    if (x != null && y != null) pairs.push({ x, y });
  }
  if (pairs.length < 14) return;
  // Keep both sides of a tied median meaningful for integer ratings.
  const threshold = split === "logged" ? 0 : median(pairs.map((p) => p.x));
  const above =
    split === "logged" || pairs.filter((p) => p.x < threshold).length < 7;
  const highLabel =
    split === "logged" ? "Logged" : (above ? "> " : "≥ ") + value(a, threshold);
  const lowLabel =
    split === "logged"
      ? "No positive log"
      : (above ? "≤ " : "< ") + value(a, threshold);
  const comparison = compareGroups(
    pairs.map(({ x, y }) => ({
      matched: above ? x > threshold : x >= threshold,
      value: y,
    })),
    highLabel,
    lowLabel,
    b.unit,
    [
      a.method || b.method ? "Same input per test" : "",
      a.standalone || b.standalone ? "Hevy days only" : "",
      `${range.length - pairs.length} unpaired`,
    ]
      .filter(Boolean)
      .join(" · "),
  );
  if (!comparison) return;
  const { left: yes, right: no } = comparison;
  const difference = yes.avg - no.avg;
  const timing =
    lag === 0 ? "same day" : lag === 1 ? "next day" : `${lag} days later`;
  const change =
    round(yes.avg) === round(no.avg) || round(difference) === 0
      ? "No measurable gap"
      : (difference > 0 ? "+" : "") + value(b, difference);
  const input = a.method || b.method ? " Same input per test." : "";
  const context =
    a.standalone || b.standalone ? " Hevy session days only." : "";
  return {
    metric: b.id,
    ...((a.group === "Oura" || b.group === "Oura") && { oura: true }),
    label: `${a.name} → ${b.name} (${timing})`,
    detail: `${window === "all" ? "All history" : `${window} days`} · ${highLabel} → ${value(b, yes.avg)} avg (${yes.n} days) · ${lowLabel} → ${value(b, no.avg)} (${no.n} days) · ${change}. ${range.length - pairs.length} unpaired.${input}${context}`,
    comparison,
    paired: true,
    period: window,
    factor: a.id,
    overlay: lag || a.standalone ? undefined : a.id,
    standalone: b.standalone,
    through: shift(end, lag),
  };
}

function journalDetail(e: JournalEntry) {
  return {
    mood: e.mood,
    clarity: e.clarity,
    pattern: e.pattern,
    impact: e.impact,
    symptoms: e.symptoms,
    medication: e.medication,
    phq: e.phq,
    note: e.note ? label(e.note, 280) : undefined,
  };
}
function clock(time: string, zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(time));
}

export function prepareHistory(source: HistoryInput, ring?: Ring) {
  const { today, settings, focus, workRatings, includeDetails } = source;
  const { tracks, journal, sessions } = tracksFor(source);
  const wearable = ring ? ringTracks(ring, today) : [];
  const morning = wearable.length
    ? similarMornings(source, wearable)
    : undefined;
  tracks.push(...wearable);
  const rows = tracks
    .flatMap((track) => {
      const d = describe(track, today);
      return d ? [{ ...d, track }] : [];
    })
    .sort(
      (a, b) =>
        Number(!!a.track.standalone) - Number(!!b.track.standalone) ||
        Number(a.track.id.startsWith("habit:")) -
          Number(b.track.id.startsWith("habit:")) ||
        a.age - b.age,
    );
  // The remote model sees only a compact, numbered catalogue. Keep the
  // full arrays here, so a multi-year query costs the same as a short one.
  const index: typeof rows = [];
  let remaining = 12000;
  for (const row of rows) {
    const cost = JSON.stringify(row.summary).length + 8;
    if (remaining < cost) continue;
    remaining -= cost;
    index.push(row);
  }
  const journalAges = includeDetails
    ? Object.keys(journal)
        .sort()
        .reverse()
        .map((day) => ago(today, day))
    : [];
  const catalog = {
    series: index.map((row, i) => [i, ...row.summary]),
    morning: morning?.detail,
    journalDaysAgo: journalAges.length ? journalAges.slice(0, 12) : undefined,
    latestSessionDaysAgo: [...sessions.keys()]
      .sort()
      .reverse()
      .slice(0, 8)
      .map((day) => ago(today, day)),
  };
  // Keep at least one current observation per source. A single busy day
  // can otherwise fill all 12 slots with gym and focus measurements.
  const candidates = index.filter(
    (row) => row.age <= 7 && row.track.group !== "Oura",
  );
  const highlights = new Set<Fact>();
  const groups = new Set<string>();
  for (const { track, fact } of candidates) {
    if (
      !groups.has(track.group) ||
      track.id === "clarity" ||
      track.id === "mood"
    )
      highlights.add(fact);
    groups.add(track.group);
  }
  for (const { fact } of candidates) highlights.add(fact);
  const recent = [...highlights].slice(0, 12);
  const weekly: Fact[] = [];
  const week = days(shift(today, -7), shift(today, -1));
  for (const { track } of index) {
    if (!["workouts", "clarity", "mood", "logged"].includes(track.id)) continue;
    const current = mean(week.map((d) => track.values[d]));
    const prior = mean(week.map((d) => track.values[shift(d, -7)]));
    if (
      current.avg == null ||
      prior.avg == null ||
      Math.min(current.n, prior.n) < 3
    )
      continue;
    const workouts = track.id === "workouts";
    if (workouts && (current.n !== 7 || prior.n !== 7)) continue;
    const figure = (avg: number, n: number) =>
      workouts ? value(track, avg * 7) : `${value(track, avg)} avg (${n} days)`;
    weekly.push({
      metric: track.id,
      label: `${track.name} · Weekly`,
      detail: `Last 7 completed days ${figure(current.avg, current.n)} · week before ${figure(prior.avg, prior.n)}`,
      through: shift(today, -1),
    });
    if (weekly.length === 3) break;
  }
  recent.push(...weekly);
  recent.push(...ringFacts(wearable, today));
  if (morning) recent.push(morning);
  if (ring && wearable.length) {
    const finding = discoveryFact(
      discoveries(ring, today, Object.fromEntries(sessions)),
    );
    if (finding) recent.push(finding);
  }
  const bedtime = wearable.find((track) => track.id === "bedtime");
  if (
    bedtime &&
    week.some(
      (day) =>
        journal[day]?.entry.clarity != null && bedtime.values[day] != null,
    )
  ) {
    const insight = clarityBedtimes(journal, bedtime.values, {
      from: shift(today, -90),
      to: shift(today, -1),
    });
    if (insight?.paired)
      recent.push({
        metric: "clarity",
        overlay: "bedtime",
        oura: true,
        paired: true,
        label: "Clarity and bedtime",
        detail: `Past 90 completed days · ${insight.summary} ${insight.method}`,
        through: shift(today, -1),
      });
  }
  // A newer ratings-only tap shouldn't hide the last detailed check-in.
  // journalAges is empty when the account hasn't opted in to details.
  const latestDetails = journalAges.find(
    (age) =>
      age <= 7 &&
      Object.keys(journal[shift(today, -age)].entry).some(
        (key) => key !== "mood" && key !== "clarity",
      ),
  );
  if (latestDetails != null) {
    recent.push({
      metric: "mood",
      label: "Mood details",
      detail: `${when(latestDetails)} · Entry recorded`,
      standalone: true,
    });
  }
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        series: tracks.map((t) => [t.id, t.name, t.unit, t.method, t.values]),
        sessions: [...sessions].sort(([a], [b]) => a.localeCompare(b)),
        journal: Object.entries(journal)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([d, j]) => [d, j.entry]),
        focus,
        workRatings,
        heightCm: settings.heightCm,
        weightKg: settings.weightKg,
      }),
    )
    .digest("hex");

  function investigate(plan: HistoryPlan) {
    const comparisons: Fact[] = [];
    const seen = new Set<string>();
    const indexed = index.map((row) => row.track);
    for (const query of plan.checks.slice(0, 8)) {
      // A single hypothesis gets one window. Don't try different windows
      // or reverse the same-day pair until a difference appears.
      const pair = [query.factor, query.outcome];
      if (!query.lag) pair.sort((a, b) => a - b);
      const key = [...pair, query.lag].join("/");
      if (seen.has(key)) continue;
      seen.add(key);
      const fact = checkHistory(indexed, today, query);
      if (fact) comparisons.push(fact);
    }
    const facts = [...comparisons, ...recent];
    const detail: unknown[] = [];
    // Whitelist each field. In particular, never serialize an entire DB
    // row, source snapshot, revision, account, key or external workout ID.
    // Reserve space for that check-in before including large workout logs.
    const offsets = new Set([
      ...(latestDetails != null ? [latestDetails] : []),
      ...plan.daysAgo.slice(0, 3),
    ]);
    let budget = 4100;
    for (const age of offsets) {
      if (!Number.isInteger(age) || age < 0 || age > 40000) continue;
      const day = shift(today, -age);
      // Keep the example days useful across providers even with many
      // wearable measurements on the same day.
      const samples = index.flatMap(({ track }, i) => {
        const v = track.values[day];
        return v == null ||
          track.standalone ||
          (track.id.startsWith("habit:") && v === 0)
          ? []
          : [[i, round(v)]];
      });
      const tests = Object.entries(focus[day] ?? {}).map(([test, r]) => {
        const scores =
          "reaction" in r
            ? {
                reaction: r.reaction,
                taps: r.taps,
                slow: r.slow,
                missed: r.missed,
                early: r.early,
              }
            : "matches" in r
              ? { matches: r.matches, errors: r.errors }
              : { span: r.span, correct: r.correct };
        return {
          test,
          time: clock(r.recorded, settings.zone),
          input: r.input,
          alertness: r.alertness,
          ...scores,
        };
      });
      const entry = journal[day]?.entry;
      const session = sessions.get(day) ?? [];
      if (!samples.length && !tests.length && !session.length && !entry)
        continue;
      const reading = {
        daysAgo: age,
        journal: includeDetails && entry ? journalDetail(entry) : undefined,
        tests: tests.length ? tests : undefined,
        work: workRatings[day]?.score,
        measurements: samples
          .sort(
            ([i], [j]) =>
              Number(index[i].track.group === "Oura") -
              Number(index[j].track.group === "Oura"),
          )
          .slice(0, 24)
          .map(([i, v]) => [index[i].track.name, v, index[i].track.unit]),
      };
      const cost = JSON.stringify(reading).length + 2;
      if (cost > budget) continue;
      detail.push(reading);
      budget -= cost;
      for (const w of session) {
        const exercises = [];
        for (const exercise of w.detail.slice(0, 12)) {
          const item = {
            name: label(exercise.name),
            sets: exercise.sets
              .slice(0, 10)
              .map((s) => [
                label(s.type, 12),
                s.kg,
                s.reps,
                s.seconds,
                s.meters,
              ]),
          };
          if (
            JSON.stringify(exercises).length + JSON.stringify(item).length >
            Math.min(1250, budget - 120)
          )
            break;
          exercises.push(item);
        }
        const workout = {
          daysAgo: age,
          start: clock(w.start, settings.zone),
          minutes: w.minutes,
          exercises,
        };
        const size = JSON.stringify(workout).length + 2;
        if (size > budget) break;
        detail.push(workout);
        budget -= size;
      }
    }
    return {
      facts,
      sources: [
        ...new Set(
          index
            .map((row) => row.track.group)
            .concat(journalAges.length ? ["Mood"] : []),
        ),
      ],
      context: {
        details: detail,
        heightCm: settings.heightCm,
        weightKg: settings.weightKg,
      },
    };
  }
  // This private mapping never enters the model catalog or browser response.
  const keys = index.map(({ track: t }) =>
    createHash("sha256")
      .update(JSON.stringify([t.group, t.id, t.name, t.unit, t.method]))
      .digest("base64url"),
  );
  const metrics = createHash("sha256")
    .update(JSON.stringify([settings.zone, includeDetails, [...keys].sort()]))
    .digest("base64url");
  return { catalog, fingerprint, facts: recent, investigate, keys, metrics };
}
export type History = ReturnType<typeof prepareHistory>;
