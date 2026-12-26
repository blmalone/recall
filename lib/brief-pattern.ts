import { days, shift } from "./calendar";
import { groupDifference, mean, median } from "./metrics";
import type { Comparison, Fact } from "./brief-facts";
import type { HistoryInput, Track } from "./brief-history";

type Pair = { matched: boolean; value: number };
type MorningInput = Pick<HistoryInput, "today" | "journal">;
const minimumGroup = 7;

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
    Math.min(yes.n, no.n) < minimumGroup ||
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

function countOf(group: Comparison["left"]) {
  return `${Math.round((group.n * group.avg) / 100)} of ${group.n}`;
}

const minimumCheckIns = 3;
// Include the reference month for the first night in the selected range,
// but only request extra Oura history when a result is possible.
export function bedtimeLookback(
  journal: MorningInput["journal"] | undefined,
  from: string,
  to: string,
) {
  if (!journal || to < shift(from, 2 * minimumGroup - 1)) return;
  const counts = { 1: 0, 3: 0 };
  for (const [day, { entry }] of Object.entries(journal)) {
    if (day < from || day > to) continue;
    const level = entry.clarity;
    if (level !== 1 && level !== 3) continue;
    if (++counts[level] === minimumCheckIns) return shift(from, -30);
  }
  return undefined;
}

// Compare bedtime on nights leading into rated days. Bedtimes in the
// dashboard are signed minutes from midnight: 23:30 is -30 and 00:30 is 30.
export function clarityBedtimes(
  journal: MorningInput["journal"],
  bedtimes: Record<string, number>,
  range: { from: string; to: string },
) {
  const start = bedtimeLookback(journal, range.from, range.to);
  if (!start) return;
  // Index the calendar once. Keep gaps in place so each reference covers
  // 30 calendar days, even when the ring missed several nights.
  const calendar = days(start, range.to);
  const readings = calendar.map((day) => bedtimes[day]);
  const nights = calendar.slice(30).flatMap((day, i) => {
    const bedtime = bedtimes[day];
    if (bedtime == null) return [];
    const prior = readings.slice(i, i + 30).filter((v) => v != null);
    if (prior.length < 14) return [];
    return [
      {
        rating: journal[day]?.entry.clarity,
        late: bedtime > median(prior) + 60,
      },
    ];
  });
  const observed = nights.filter((row) => row.rating != null);
  // Choose the more frequently recorded exception before looking at bedtime.
  const foggy = observed.filter((row) => row.rating === 1).length;
  const sharp = observed.filter((row) => row.rating === 3).length;
  const level = foggy >= sharp ? 1 : 3;
  const rating = level === 1 ? "foggy" : "sharp";
  const count = Math.max(foggy, sharp);
  const method =
    "Late means over an hour past your usual bedtime, based on the median of at least 14 nights in the previous 30 days.";

  // Someone logging only unusual days may never have a second group.
  // Give raw context in Insights, without assigning a rating to any other day
  // or presenting overlapping counts to the model as an association.
  if (Math.min(count, observed.length - count) < minimumGroup) {
    if (count < minimumCheckIns || nights.length < 30) return;
    const late = observed.filter((r) => r.rating === level && r.late).length;
    return {
      paired: false,
      summary: `${late} of ${count} ${rating} check-ins followed a late bedtime. Overall, ${nights.filter((row) => row.late).length} of ${nights.length} nights were late.`,
      method: `${method} The overall count includes those nights and nights without a check-in. Skipped days stay unrated.`,
    };
  }
  const comparison = compareGroups(
    observed.map((row) => ({
      matched: row.rating === level,
      value: row.late ? 100 : 0,
    })),
    rating,
    "Other ratings",
    "%",
  );
  if (comparison?.support !== "repeated") return;
  const { left, right } = comparison;
  return {
    paired: true,
    summary: `A late bedtime preceded ${countOf(left)} ${rating} check-ins and ${countOf(right)} other check-ins.`,
    method: `${method} Only rated days count. The difference held in both halves of the period.`,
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
  ["clarity", "Mental clarity", "%"],
  ["mood", "Mood", "/5"],
  ["stress", "Daytime stress", "min"],
  ["restored", "Restored time", "min"],
] as const;
type Rating = "foggy" | "sharp";

function compareOutcomes(
  source: MorningInput,
  dates: { day: string; matched: boolean }[],
  ring: Track[],
) {
  // Priority is fixed before looking at the differences. Never choose the
  // endpoint with the largest gap.
  for (const [metric, name, unit] of outcomes) {
    const pairs: Pair[] = [];
    let note: string | undefined;
    let rating: Rating | undefined;
    if (metric === "stress" || metric === "restored") {
      // Daytime totals are sensitive to time off the finger. Only compare
      // completed dates with known, near-full wear and an actual reading.
      const minutes = ring.find((track) => track.id === metric)?.values;
      const off = ring.find((track) => track.id === "nonWear")?.values;
      if (!minutes || !off) continue;
      for (const { day, matched } of dates) {
        const value = minutes[day];
        if (value != null && off[day] != null && off[day] <= 120)
          pairs.push({ matched, value });
      }
      note = "At least 22 hours of ring wear. Movement affects tracking.";
    } else {
      for (const { day, matched } of dates) {
        const value = source.journal[day]?.entry[metric];
        if (value != null) pairs.push({ matched, value });
      }
      if (metric === "clarity") {
        // Count explicit reports, including explicit Normal. There is no
        // denominator for the person's other days, even with ring coverage.
        const levels = new Set(pairs.map((p) => p.value));
        if (levels.size < 2) continue;
        const level = levels.has(1) ? 1 : 3;
        rating = level === 1 ? "foggy" : "sharp";
        for (const pair of pairs) pair.value = pair.value === level ? 100 : 0;
        note = "Rated days only. Skipped days are unknown.";
      } else note = "Rated days only.";
    }
    const result = compareGroups(
      pairs,
      "Similar mornings",
      "Other mornings",
      unit,
      note,
    );
    const n = pairs.filter((p) => p.matched).length;
    if (result) {
      const label =
        rating === "foggy"
          ? "Foggy check-ins"
          : rating === "sharp"
            ? "Sharp check-ins"
            : name;
      return { metric, name: label, result, rating };
    }
    // If the primary outcome has adequate coverage but is sensitive to
    // one date, avoid shopping for a more flattering secondary outcome.
    if (Math.min(n, pairs.length - n) >= minimumGroup) break;
  }
  return undefined;
}

function outcomeLine(metric: string, c: Comparison, rating?: Rating) {
  if (c.support !== "repeated" && c.support !== "even") return;
  const { left, right } = c;
  const gap = left.avg - right.avg;
  const base = `On ${left.n} similar days`;
  if (metric === "stress" || metric === "restored") {
    const zone = metric === "stress" ? "high stress" : "restored time";
    const minutes = Math.round(Math.abs(gap));
    return minutes
      ? `${base}, Oura recorded ${minutes} ${minutes === 1 ? "minute" : "minutes"} ${gap > 0 ? "more" : "less"} ${zone} on average than on other days.`
      : `${base}, Oura recorded about as much ${zone} as on other days.`;
  }
  if (rating) {
    return `You felt ${rating} on ${countOf(left)} similar days you rated, compared with ${countOf(right)} other rated days.`;
  }
  const amount = Math.abs(+gap.toFixed(1));
  if (!amount)
    return `${base} you rated, your average mood was about the same as on other rated days.`;
  return `${base} you rated, your mood averaged ${amount} ${amount === 1 ? "point" : "points"} ${gap > 0 ? "higher" : "lower"} than on other rated days.`;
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
  const link = compareOutcomes(source, dates, ring);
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
    (link && outcomeLine(link.metric, link.result, link.rating)) || frequency;
  const morning: Morning = {
    conditions,
    similar,
    total,
    streak,
    recent,
    outcome: link?.name,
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
