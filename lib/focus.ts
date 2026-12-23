import { z } from "zod";

export const reactionMs = 180_000;
export const matchingMs = 90_000;
export const timeoutMs = 2_000;
export const earlyMs = 100;

// Only these summaries leave the browser. No stimulus sequence or raw tap log.
export const focusSchema = z
  .strictObject({
    input: z.enum(["touch", "mouse", "keyboard"]),
    alertness: z.int().min(1).max(5),
    reaction: z.int().min(earlyMs).max(timeoutMs),
    taps: z.int().min(20).max(120),
    slow: z.int().nonnegative(),
    missed: z.int().nonnegative(),
    early: z.int().nonnegative(),
    matches: z.int().nonnegative(),
    errors: z.int().nonnegative(),
  })
  .refine(
    (s) =>
      s.slow <= s.taps &&
      s.missed <= s.taps &&
      s.early <= s.taps &&
      s.matches + s.errors >= 5 &&
      s.matches + s.errors <= 900,
  );

export type FocusResult = z.infer<typeof focusSchema>;
type Entry = { recorded: string; revision: string };
export type FocusCheck = FocusResult & Entry;
export type WorkRating = { score: number } & Entry;

export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[half]
    : (sorted[half - 1] + sorted[half]) / 2;
}

export function reactionSummary(
  times: number[],
  missed: number,
  early: number,
) {
  const taps = times.length;
  if (taps < 20 || missed > taps || early > taps) return;
  return {
    reaction: Math.round(median(times)),
    taps,
    slow: times.filter((time) => time >= 500).length,
    missed,
    early,
  };
}

export function slowRate(s: FocusCheck) {
  return (100 * (s.slow + s.missed)) / (s.taps + s.missed);
}
