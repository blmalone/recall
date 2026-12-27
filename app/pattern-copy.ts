import { BedDouble, Brain, Footprints, HeartPulse, Moon } from "lucide-react";
import type { PatternId, PersonalPattern } from "../lib/insights";
import { lilac, mint, sky } from "../lib/signals";

export const topics = {
  bedtime: {
    label: "Sleep timing",
    icon: Moon,
    color: lilac,
    question: "What changes when you go to bed later?",
    evidence: "Sleep on the later night",
    method:
      "Nights are paired one week apart when bedtimes differ by 45–75 minutes. Each night appears once. The bars show average time in bed. Sleep totals exclude time awake.",
  },
  sleep: {
    label: "Catch-up sleep",
    icon: BedDouble,
    color: sky,
    question: "How much sleep comes back?",
    evidence: "Sleep the following night",
    method:
      "A short night is at least an hour below the median of the previous 30 days, with at least 20 readings. Both nights use that same reference. This measures time asleep, not how rested you felt.",
  },
  steps: {
    label: "Steps & resting pulse",
    icon: Footprints,
    color: mint,
    question: "Was your pulse different before you walked?",
    evidence: "Pulse before high-step days",
    method:
      "We compare the lowest sleeping heart rate on either side of days with at least 22 hours of ring wear. The 10,000-step cutoff is for comparison only.",
  },
  hrv: {
    label: "Heart rate variability",
    icon: HeartPulse,
    color: "#ffaebc",
    question: "How often does low HRV repeat?",
    evidence: "Another low HRV reading",
    method:
      "Low means at least 15 ms below the median of the previous 30 days, with at least 20 readings. Each night has its own reference. This is a personal comparison threshold.",
  },
  clarity: {
    label: "Mental clarity",
    icon: Brain,
    color: "#dfb7ff",
    question: "Do you feel foggier after a late night?",
    evidence: "Foggy check-ins",
    method:
      "Late means more than an hour past your median bedtime in the preceding 30 days, with at least 14 readings. Only days you rated count. If you mostly log unusual days, the rates will reflect that.",
  },
} satisfies Record<PatternId, unknown>;

export function duration(value: number) {
  const minutes = Math.round(Math.abs(value));
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
    : `${minutes}m`;
}
export function delta(n: number) {
  const rounded = Math.round(n);
  return rounded === 0
    ? "No change"
    : duration(rounded) + (rounded > 0 ? " more" : " less");
}

export function sampleLabel(item: PersonalPattern, n = item.rows.length) {
  const unit = {
    bedtime: "pair",
    sleep: "short night",
    steps: "day",
    hrv: "night pair",
    clarity: "check-in",
  }[item.id];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
const minutes = (v: number) =>
  `${Math.abs(v)} minute${Math.abs(v) === 1 ? "" : "s"}`;

export function describePattern(item: PersonalPattern) {
  const n = item.rows.length;
  switch (item.id) {
    case "bedtime": {
      const { change, wake, delay, less, more, sensitive } = item.total;
      const unsteady =
        (sensitive && change !== 0) ||
        (item.earlier &&
          item.recent &&
          item.earlier.change * item.recent.change < 0);
      const difference =
        change === 0
          ? "about the same sleep"
          : minutes(change) + (change < 0 ? " less sleep" : " more sleep");
      const count = change > 0 ? more : less;
      const later = Math.abs(delay - 60) <= 2 ? "An hour" : minutes(delay);
      return {
        title: unsteady
          ? "Later bedtimes, mixed results"
          : `${later} later to bed, ${difference}`,
        lead: unsteady
          ? `On average you got ${difference} on the later night. ${sensitive ? "One pair can change the result." : "The direction changed in the last 90 days."}`
          : `You woke up ${wake === 0 ? "at the same time" : minutes(wake) + (wake > 0 ? " later" : " earlier")} on average.`,
        row: unsteady
          ? "How bedtime and sleep varied"
          : change < 0
            ? "Later bedtimes, shorter nights"
            : topics.bedtime.question,
        note:
          change === 0
            ? "Average sleep duration"
            : `${count} of ${n} pairs matched`,
        takeaway:
          change === 0
            ? `On the later night, you slept less in ${less} pairs and more in ${more}.`
            : `You slept ${change > 0 ? "more" : "less"} on the later night in ${count} of ${n} pairs.`,
      };
    }
    case "sleep": {
      const { next, loss, caughtUp } = item.total;
      const extra =
        next === 0
          ? "about your usual amount"
          : minutes(next) +
            (next > 0 ? " more than usual" : " less than usual");
      const full = `You made up the full difference the following night in ${caughtUp} of ${n} cases.`;
      return {
        title:
          caughtUp / n < 0.2
            ? "One night rarely closed the gap"
            : caughtUp / n > 0.5
              ? "Most short nights balanced out"
              : "The night after a short sleep",
        lead: `After sleeping ${loss} minutes less than usual, you averaged ${extra} the next night.`,
        row: topics.sleep.question,
        note: item.total.sensitive
          ? "One night can change the result"
          : "Compared with your usual sleep",
        takeaway: full,
      };
    }
    case "steps": {
      const { high, other } = item.total;
      const before = +(high.before - other.before).toFixed(1);
      const after = +(high.after - other.after).toFixed(1);
      const direction = before < 0 ? "lower" : "higher";
      const first =
        !item.total.sensitive &&
        Math.abs(before) >= 0.5 &&
        before * after > 0 &&
        Math.abs(after) >= 0.5;
      return {
        title: first
          ? `The ${direction} pulse came first`
          : "Resting pulse around 10,000-step days",
        lead:
          Math.abs(before) < 0.5
            ? "Your resting heart rate was similar before both kinds of day."
            : `Your resting heart rate was ${Math.abs(before)} bpm ${direction} the night before days with 10,000 steps or more.`,
        row: first
          ? `The ${direction} pulse came first`
          : topics.steps.question,
        note: item.total.sensitive
          ? "One day can change the result"
          : "Lowest overnight heart rate",
        takeaway: `We compared ${high.n} days with at least 10,000 steps and ${other.n} days below that mark. Both groups need a reading before and after each day.`,
      };
    }
    case "hrv": {
      const { low, other } = item.total;
      const gap = (r: typeof item.total) => r.low.percent - r.other.percent;
      const mixed =
        item.earlier && item.recent && gap(item.earlier) * gap(item.recent) < 0;
      const weaker =
        item.earlier &&
        item.recent &&
        Math.abs(gap(item.earlier)) - Math.abs(gap(item.recent)) >= 10;
      return {
        title: mixed
          ? "The HRV pattern changed direction"
          : weaker
            ? "The HRV gap narrowed lately"
            : `Low HRV repeated ${low.count} out of ${low.n} times`,
        lead: `Overall, HRV was low again after ${low.percent}% of low nights, compared with ${other.percent}% of other nights.`,
        row: weaker && !mixed ? "A smaller gap lately" : topics.hrv.question,
        note: item.total.sensitive
          ? "One night can change the result"
          : "Relative to your 30-day median",
        takeaway: `A low reading followed ${low.count} of ${low.n} low nights and ${other.count} of ${other.n} other nights.`,
      };
    }
    case "clarity": {
      const { late, other } = item.total;
      return {
        title: "How you felt after a late night",
        lead: `You reported feeling foggy on ${late.percent}% of rated days after a late bedtime and ${other.percent}% after other nights.`,
        row: topics.clarity.question,
        note: "Rated days only",
        takeaway: `You marked ${late.count} of ${late.n} check-ins as foggy after late bedtimes, and ${other.count} of ${other.n} after other nights.`,
      };
    }
  }
}

export function periodResult(
  item: PersonalPattern,
  period: "earlier" | "recent",
) {
  const result = item[period];
  if (!result) return "Too few readings";
  if ("change" in result) return delta(result.change);
  if ("next" in result) return `${delta(result.next)} next night`;
  if ("high" in result) {
    const bpm = +(result.high.before - result.other.before).toFixed(1);
    return bpm === 0
      ? "Same pulse before"
      : `${Math.abs(bpm)} bpm ${bpm < 0 ? "lower" : "higher"} before`;
  }
  const first = "low" in result ? result.low : result.late;
  return `${first.percent}% vs ${result.other.percent}%`;
}
