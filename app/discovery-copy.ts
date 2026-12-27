import { Dumbbell, Moon, History } from "lucide-react";
import { lilac, mint, sky } from "../lib/signals";
import {
  describeDifference,
  difference,
  minimumPairs,
  minimumPeriod,
  questions,
  type Discovery,
  type DiscoveryId,
} from "../lib/discoveries";

export const topics = {
  readiness: {
    icon: Dumbbell,
    color: mint,
    heading: "Reps on low-readiness days",
    method:
      "Low means at least 8 points below your usual readiness. Usual days are within 4 points. Scores must differ by at least 5. We use the first lift in the low day’s workout where your heaviest working set had the same weight on both days. We skip warm-ups, assisted lifts, bodyweight sets and days with multiple workouts.",
    limit: "Planned reps and effort can vary even at the same weight.",
    pending:
      "We’re looking for the same lift and weight on days with low and usual Oura readiness.",
  },
  timing: {
    icon: Moon,
    color: lilac,
    heading: "HRV on later nights",
    method:
      "Late means at least an hour past your usual bedtime. The other bedtime is within 30 minutes of usual. Bedtimes must be at least 45 minutes apart, with sleep lengths within 15 minutes. We match weekday mornings with weekdays and weekends with weekends.",
    limit: "Wake times and other parts of your routine can still differ.",
    pending:
      "We’re matching late and usual bedtimes with similar sleep lengths.",
  },
  carryover: {
    icon: History,
    color: sky,
    heading: "Resting pulse after less sleep",
    method:
      "Both final nights are within 30 minutes of usual and 15 minutes of each other. Over the three nights before them, sleep averaged at least 30 minutes below usual on one side and within 15 minutes on the other. Those averages must differ by at least 20 minutes. We match weekdays with weekdays and weekends with weekends. The four-night stretches never overlap.",
    limit:
      "A difference in resting heart rate alone can’t tell you how rested you were.",
    pending:
      "We’re matching nights of typical length after different amounts of sleep over the previous three nights.",
  },
} as const;

export function pairCount(n: number) {
  return `${n} ${n === 1 ? "pair" : "pairs"}`;
}
export function withUnit(id: DiscoveryId, value: number, signed = false) {
  const rounded = +Math.abs(value).toFixed(1);
  const sign = !rounded ? "" : value < 0 ? "−" : signed ? "+" : "";
  const unit = id === "readiness" && rounded === 1 ? "rep" : questions[id].unit;
  return `${sign}${rounded} ${unit}`;
}

export function takeaway(item: Discovery) {
  const { id, status, overall } = item;
  if (status === "learning" || !overall) {
    if (!overall) return topics[id].pending;
    return item.recent.n < minimumPeriod
      ? "There are too few recent pairs to check whether the earlier result held up."
      : "There are too few earlier pairs to check whether the recent result holds up.";
  }
  if (status === "repeated") return describeDifference(id, overall.delta);
  if (id === "readiness") {
    const matched = item.pairs.filter(
      (p) => p.changed.outcome >= p.usual.outcome,
    ).length;
    return `At the same weight, you matched or beat your usual-day rep count in ${matched} of ${item.pairs.length} low-readiness workouts.`;
  }
  const reading = id === "timing" ? "HRV" : "resting heart rate";
  if (status === "small")
    return `The average gap in ${reading} was under ${withUnit(id, questions[id].floor)} in both periods.`;
  if (
    item.earlier.result &&
    item.recent.result &&
    item.earlier.result.delta * item.recent.result.delta < 0
  )
    return `The ${reading} difference reversed from ${withUnit(id, item.earlier.result.delta, true)} in earlier months to ${withUnit(id, item.recent.result.delta, true)} in the last 90 days.`;
  const lower = item.pairs.filter((pair) => difference(pair) < 0).length;
  const higher = item.pairs.filter((pair) => difference(pair) > 0).length;
  const tied = item.pairs.length - lower - higher;
  const when =
    id === "timing"
      ? "On later nights"
      : "After less sleep across three nights";
  return `${when}, ${reading} was lower in ${pairCount(lower)} and higher in ${higher}.${tied ? ` ${tied} tied.` : ""}`;
}

export function evidenceSummary(item: Discovery) {
  switch (item.status) {
    case "learning":
      return `We need ${minimumPairs} pairs, including ${minimumPeriod} in each period, to check for a repeat.`;
    case "repeated":
      return "The difference held in both periods, even after leaving out any one pair.";
    case "small":
      return "The averages were close in both periods. Individual days can still differ.";
    case "mixed":
      return "The gap didn’t hold up consistently across pairs and periods.";
  }
}

export function resultLabel(item: Discovery) {
  switch (item.status) {
    case "learning":
      return "Still learning";
    case "small":
      return "Similar averages";
    case "mixed":
      return "Mixed results";
    case "repeated": {
      const higher = (item.overall?.delta ?? 0) > 0;
      const outcome =
        item.id === "readiness"
          ? `${higher ? "More" : "Fewer"} reps`
          : (higher ? "Higher " : "Lower ") +
            (item.id === "timing" ? "HRV" : "pulse");
      return `${outcome} in ${item.overall?.count} of ${item.pairs.length} pairs`;
    }
  }
}
