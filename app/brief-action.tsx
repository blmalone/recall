import { ArrowUpRight, Check, Smile, Sun } from "lucide-react";
import type { BriefReport } from "../lib/brief";
import type { FocusTest } from "../lib/focus";
import { format } from "../lib/metrics";
import type { Controls } from "./client";
import { tasks } from "./focus";

const tests: Record<string, FocusTest> = {
  reaction: "reaction",
  slowRate: "reaction",
  matches: "matching",
  errors: "matching",
  digitSpan: "memory",
  recallAccuracy: "memory",
};

function goToRating(selector: string) {
  const target = document.querySelector<HTMLButtonElement>(selector);
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({
    block: "center",
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
  });
}

export function BriefAction({
  report,
  model,
  afternoon,
  open,
  trend,
}: Pick<Controls, "model" | "afternoon" | "open" | "trend"> & {
  report: BriefReport;
}) {
  const { today, data, metrics } = model;
  const pattern = report.evidence.find((f) => f.morning);
  const primary = pattern ?? report.evidence[0];
  if (!primary) return null;
  const metric = pattern && !pattern.comparison ? "reaction" : primary.metric;
  const test =
    tests[metric] ??
    (["sleep", "readiness", "hrv", "rhr", "alertness"].includes(metric)
      ? "reaction"
      : undefined);
  if (test) {
    const { icon: Icon, duration } = tasks[test];
    const result = data.focus?.[today]?.[test];
    if (!result) {
      return (
        <button
          type="button"
          className="briefAction"
          onClick={() => open({ focus: today, test })}
        >
          <Icon />
          {test === "reaction"
            ? "Test reactions"
            : test === "memory"
              ? "Test memory"
              : "Try matching"}
          <span>{duration}</span>
        </button>
      );
    }
    // A saved test closes the loop immediately, even if the AI brief was
    // generated before it. See why compares only like-for-like results.
    const key =
      test === "reaction"
        ? "reaction"
        : test === "memory"
          ? "digitSpan"
          : "matches";
    const m = metrics[key];
    const value = m.values[today];
    return (
      <button
        type="button"
        className="briefAction recorded"
        onClick={() => trend(key, today)}
        title={m.name}
      >
        <Check /> Today · {format(m, value)}
        <ArrowUpRight />
      </button>
    );
  }
  if (metric === "mood" && !data.journal?.[today]?.entry.mood) {
    return (
      <button
        type="button"
        className="briefAction"
        onClick={() => goToRating(".quickMood .moodFaces button")}
      >
        <Smile /> Log mood
      </button>
    );
  }
  if (metric === "workFocus" && afternoon && !data.workRatings?.[today]) {
    return (
      <button
        type="button"
        className="briefAction"
        onClick={() => goToRating(".focusPanel .workRating .focusScale button")}
      >
        <Sun /> Rate work focus
      </button>
    );
  }
  if (primary.standalone && !pattern?.comparison) return null;
  if (!metrics[metric]) return null;
  return (
    <button
      type="button"
      className="briefAction"
      onClick={() =>
        trend(metric, primary.through ?? today, {
          period: primary.period ?? (primary.paired ? "90" : "30"),
          overlay: primary.overlay,
        })
      }
    >
      View trend <ArrowUpRight />
    </button>
  );
}
