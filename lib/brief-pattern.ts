import { days, fromNoon, shift } from "./calendar";
import { readingFor, type FocusInput } from "./focus";
import { groupDifference, mean } from "./metrics";
import type { Comparison, Fact } from "./brief-facts";
import type { HistoryInput, Track } from "./brief-history";

type Pair = { matched: boolean; value: number };
type MorningInput = Pick<
  HistoryInput,
  "today" | "settings" | "focus" | "workRatings" | "journal"
>;

// Compare chronological pairs, without filling gaps. Seven per group is
// a display threshold, not a claim of statistical significance.
export function compareGroups(
  pairs: Pair[],
  left: string,
  right: string,
  unit: string,
  note?: string,
): Comparison | undefined {
  const values = (rows: Pair[], match: boolean) =>
    rows.filter((p) => p.matched === match).map((p) => p.value);
  const { yes, no, sensitive, difference } = groupDifference(
    values(pairs, true),
    values(pairs, false),
    0,
    0,
  );
  if (
    Math.min(yes.n, no.n) < 7 ||
    yes.avg == null ||
    no.avg == null ||
    difference == null ||
    sensitive
  )
    return;

  // A change in habits, hardware or practice over time can masquerade as
  // an association. Require the same direction in both chronological halves
  // before promoting a directional comparison to the main takeaway.
  const cut = Math.floor(pairs.length / 2);
  let support: Comparison["support"] = "repeated";
  if (Math.abs(difference) < 0.005) support = "even";
  else {
    for (const half of [pairs.slice(0, cut), pairs.slice(cut)]) {
      const a = mean(values(half, true)),
        b = mean(values(half, false));
      if (Math.min(a.n, b.n) < 3 || a.avg == null || b.avg == null) {
        if (support !== "mixed") support = "limited";
      } else if ((a.avg - b.avg) * difference <= 0) support = "mixed";
    }
  }
  return {
    left: { label: left, avg: yes.avg, n: yes.n },
    right: { label: right, avg: no.avg, n: no.n },
    support,
    unit,
    note,
  };
}

type Condition = {
  metric: string;
  label: string;
  side: "lower" | "upper";
};
export type Morning = {
  conditions: Condition[];
  similar: number;
  total: number;
  streak: number;
  recent: { similar: number; total: number };
  outcome?: string;
  test?: { input: FocusInput; pm: boolean };
  // Coverage for the first test, even when there's too little to compare.
  reactions?: { similar: number; other: number; note?: string };
  takeaway: string;
};

// Use the same rule on every date, including today. Only earlier nights
// contribute to that date's reference. Tied readings do not count as lower
// or higher. No clinical cutoffs, future readings or outcome-driven splits.
function standing(track: Track, day: string) {
  const current = track.values[day];
  if (current == null) return;
  const prior = days(shift(day, -30), shift(day, -1))
    .map((d) => track.values[d])
    .filter((v) => v != null);
  if (prior.length < 14) return;
  const higher = prior.filter((v) => v > current).length;
  const lower = prior.filter((v) => v < current).length;
  const condition: Condition = {
    metric: track.id,
    label: track.name,
    side: higher > lower ? "lower" : "upper",
  };
  return { condition, rank: Math.max(higher, lower) / prior.length, track };
}

// The brief and the browser timeline must use exactly the same rule.
// A missing value or reference period is a gap, never a negative match.
export function matchMorning(
  conditions: Morning["conditions"],
  tracks: Record<string, Track>,
  day: string,
) {
  const ranks = conditions.map(
    ({ metric }) => tracks[metric] && standing(tracks[metric], day),
  );
  if (ranks.some((r) => !r)) return;
  const threshold = conditions.length > 1 ? 2 / 3 : 0.9;
  return ranks.every(
    (r, i) =>
      r && r.rank >= threshold && r.condition.side === conditions[i].side,
  );
}

export function describeMorning(conditions: Morning["conditions"]) {
  return conditions
    .map(({ label, side }, i) => {
      const name = i && label !== "HRV" ? label.toLowerCase() : label;
      return `${name} in your ${side} ${conditions.length > 1 ? "third" : "tenth"}`;
    })
    .join(" and ");
}

const outcomes = [
  ["reaction", "Reaction time", "ms"],
  ["workFocus", "Focus at work", "/5"],
  ["matches", "Symbol matches", "correct"],
  ["digitSpan", "Digit span", "digits"],
  ["mood", "Mood", "/5"],
] as const;

function performance(
  source: MorningInput,
  dates: { day: string; matched: boolean }[],
) {
  // Priority is fixed before looking at the differences. Never choose the
  // endpoint with the largest gap. Compare like input methods and dayparts.
  const { focus, settings, today } = source;
  let reactions: Morning["reactions"];
  for (const [metric, name, unit] of outcomes) {
    const pairs: Pair[] = [];
    let note: string | undefined;
    let methodUsed: Morning["test"];
    if (metric === "workFocus" || metric === "mood") {
      for (const { day, matched } of dates) {
        const value =
          metric === "workFocus"
            ? source.workRatings[day]?.score
            : source.journal[day]?.entry.mood;
        if (value != null) pairs.push({ matched, value });
      }
    } else {
      const test =
        metric === "reaction"
          ? "reaction"
          : metric === "matches"
            ? "matching"
            : "memory";
      const prior = dates.flatMap(({ day, matched }) => {
        const result = focus[day]?.[test];
        if (!result) return [];
        const value =
          "reaction" in result
            ? result.reaction
            : "matches" in result
              ? result.matches
              : result.span;
        return [
          {
            matched,
            value,
            input: result.input,
            pm: fromNoon(result.recorded, settings.zone),
          },
        ];
      });
      const current = readingFor(focus[today], metric);
      const method = current?.input ?? prior.at(-1)?.input;
      if (!method) continue;
      const same = prior.filter((p) => p.input === method);
      const pm = current
        ? fromNoon(current.recorded, settings.zone)
        : same.filter((p) => p.pm).length > same.length / 2;
      for (const p of same) if (p.pm === pm) pairs.push(p);
      methodUsed = { input: method, pm };
      note = `${method} · ${pm ? "from noon" : "before noon"}`;
    }
    const result = compareGroups(
      pairs,
      "Similar mornings",
      "Other mornings",
      unit,
      note,
    );
    const n = pairs.filter((p) => p.matched).length;
    if (metric === "reaction")
      reactions = { similar: n, other: pairs.length - n, note };
    if (result) return { link: { metric, name, result, methodUsed } };
    // If the primary outcome has adequate coverage but is sensitive to
    // one date, avoid shopping for a more flattering secondary outcome.
    if (Math.min(n, pairs.length - n) >= 7) break;
  }
  return { reactions };
}

function performanceLine(metric: string, c: Comparison) {
  if (c.support !== "repeated" && c.support !== "even") return;
  const { left, right } = c;
  const gap = left.avg - right.avg;
  const base = `On ${left.n} similar days`;
  const amount = Math.abs(+gap.toFixed(metric === "reaction" ? 0 : 1));
  const outcome =
    metric === "reaction"
      ? "reaction time"
      : metric === "workFocus"
        ? "work focus"
        : metric === "matches"
          ? "symbol matching"
          : metric === "digitSpan"
            ? "digit span"
            : "mood";
  if (!amount)
    return `${base}, your average ${outcome} was about the same as on other days.`;
  if (metric === "reaction")
    return `${base}, you reacted ${amount} ms ${gap > 0 ? "slower" : "faster"} on average than on other days.`;
  const unit =
    metric === "matches" ? "match" : metric === "digitSpan" ? "digit" : "point";
  const plural =
    amount === 1 ? unit : unit === "match" ? "matches" : unit + "s";
  return `${base}, your ${outcome} averaged ${amount} ${plural} ${gap > 0 ? "higher" : "lower"} than on other days.`;
}

export function similarMornings(
  source: MorningInput,
  ring: Track[],
): Fact | undefined {
  const { today } = source;
  const ranked = ["hrv", "rhr", "sleep", "deep", "readiness"].flatMap((id) => {
    const track = ring.find((t) => t.id === id);
    const entry = track && standing(track, today);
    return entry && entry.rank >= 2 / 3 ? [entry] : [];
  });
  if (!ranked.length) return;
  const [a, b] = ranked;
  const picked =
    a.track.id === "hrv" &&
    b?.track.id === "rhr" &&
    a.condition.side !== b.condition.side
      ? [a, b]
      : [ranked.sort((x, y) => y.rank - x.rank)[0]];
  // A single reading in the outer third is commonplace across five
  // measures. Reserve single-signal comparisons for the outer tenth.
  const conditions = picked.map((p) => p.condition);
  const tracks = Object.fromEntries(
    picked.map(({ track }) => [track.id, track]),
  );
  if (!matchMorning(conditions, tracks, today)) return;
  const dates: { day: string; matched: boolean }[] = [];
  let streak = 1;
  for (const day of days(shift(today, -365), shift(today, -1))) {
    const matched = matchMorning(conditions, tracks, day);
    if (matched != null) dates.push({ day, matched });
  }
  if (dates.length < 14) return;
  for (
    let i = dates.length - 1;
    i >= 0 && dates[i].matched && dates[i].day === shift(today, -streak);
    i--
  )
    streak++;
  const similar = dates.filter((d) => d.matched).length;
  const total = dates.length;
  const { link, reactions } = performance(source, dates);
  const comparison = link?.result;
  const description = describeMorning(conditions);
  const boundary = shift(today, -30);
  const lastMonth = dates.filter((d) => d.day >= boundary);
  const recent = {
    similar: lastMonth.filter((d) => d.matched).length,
    total: lastMonth.length,
  };
  const count = `${similar} of ${total} earlier mornings`;
  const condition = conditions.length > 1 ? "combination" : "pattern";
  const frequency =
    streak >= 3
      ? `This is the ${streak}${ordinal(streak)} morning in a row with this ${condition}.`
      : similar
        ? `You’ve seen this ${condition} on ${count}.`
        : `This is the first such morning in ${total + 1} recorded mornings.`;
  const takeaway =
    (link && performanceLine(link.metric, link.result)) || frequency;
  const morning: Morning = {
    conditions,
    similar,
    total,
    streak,
    recent,
    outcome: link?.name,
    test: link?.methodUsed,
    reactions,
    takeaway,
  };
  return {
    label: "Mornings like this",
    detail: `Today: ${description} versus each morning's prior 30 days. Also on ${count} in the past year, including ${recent.similar} of ${recent.total} in the prior 30 days. Current run: ${streak} day(s). ${takeaway}`,
    metric: link?.metric ?? conditions[0].metric,
    morning,
    oura: true,
    comparison,
    paired: !!comparison,
    through: shift(today, -1),
    standalone: true,
    period: "365",
  };
}

function ordinal(n: number) {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}
