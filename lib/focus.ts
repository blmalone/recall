import { z } from "zod";

export const reactionMs = 180_000;
export const matchingMs = 90_000;
export const timeoutMs = 2_000;
export const earlyMs = 100;
export const memoryRounds = 8;
const firstLength = 4;
const maxLength = 9;

const memorySchema = z
  .strictObject({
    span: z.int().min(0).max(maxLength),
    correct: z.int().min(0).max(memoryRounds),
  })
  .refine(({ span, correct }) => {
    if (!correct) return span === 0;
    // Each hit raises the next length by one, and a drop costs two misses.
    const upper = firstLength + correct - 1;
    const drops = Math.floor((memoryRounds - correct) / 2);
    const lower = Math.max(2, Math.min(maxLength, upper - drops));
    return span >= lower && span <= upper;
  });
export type MemoryResult = z.infer<typeof memorySchema>;

// A save always contains one complete test. Keep prompts and raw answers local.
const context = {
  input: z.enum(["touch", "mouse", "keyboard"]),
  alertness: z.int().min(1).max(5),
};
const reaction = z
  .strictObject({
    ...context,
    test: z.literal("reaction"),
    reaction: z.int().min(earlyMs).max(timeoutMs),
    taps: z.int().min(20).max(120),
    slow: z.int().nonnegative(),
    missed: z.int().nonnegative(),
    early: z.int().nonnegative(),
  })
  .refine((s) => s.slow <= s.taps && s.missed <= s.taps && s.early <= s.taps);
const matching = z
  .strictObject({
    ...context,
    test: z.literal("matching"),
    matches: z.int().nonnegative(),
    errors: z.int().nonnegative(),
  })
  .refine((s) => s.matches + s.errors >= 5 && s.matches + s.errors <= 900);
const memory = memorySchema.safeExtend({
  ...context,
  test: z.literal("memory"),
});

export const focusSchema = z.discriminatedUnion("test", [
  reaction,
  matching,
  memory,
]);
export type FocusResult = z.infer<typeof focusSchema>;
export const focusTests = ["matching", "memory", "reaction"] as const;
export type FocusTest = (typeof focusTests)[number];
export type FocusInput = FocusResult["input"];
type Entry = { recorded: string; revision: string };
export type FocusCheck = {
  [T in FocusTest]?: Omit<Extract<FocusResult, { test: T }>, "test"> & Entry;
};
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

export function testForMetric(metric: string): FocusTest | undefined {
  switch (metric) {
    case "reaction":
    case "slowRate":
      return "reaction";
    case "matches":
    case "errors":
      return "matching";
    case "digitSpan":
    case "recallAccuracy":
      return "memory";
    default:
      return undefined;
  }
}

// The day's alertness trend uses the earliest saved test. Comparisons with
// one test use the rating and input from that specific attempt.
export function readingFor(check: FocusCheck | undefined, metric: string) {
  if (!check) return;
  if (metric === "alertness")
    return Object.values(check).sort((a, b) =>
      a.recorded.localeCompare(b.recorded),
    )[0];
  const test = testForMetric(metric);
  return test && check[test];
}

export function slowRate(
  s: Pick<NonNullable<FocusCheck["reaction"]>, "slow" | "taps" | "missed">,
) {
  return (100 * (s.slow + s.missed)) / (s.taps + s.missed);
}

export const initialMemory = {
  length: firstLength,
  completed: 0,
  missedLast: false,
  span: 0,
  correct: 0,
};

// Keep zeroes as digits. Draw without replacement and avoid obvious runs
// such as 123, 864 or 357. At most one candidate is excluded each time.
export function memoryDigits(length: number) {
  if (!Number.isInteger(length) || length < 2 || length > maxLength)
    throw new RangeError("Invalid digit count");
  const digits: number[] = [];
  while (digits.length < length) {
    const i = digits.length;
    const skip = i < 2 ? -1 : 2 * digits[i - 1] - digits[i - 2];
    const choices = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
      (d) => d !== skip && !digits.includes(d),
    );
    digits.push(choices[Math.floor(Math.random() * choices.length)]);
  }
  return digits.join("");
}

// One exact reversal moves up. Two consecutive misses move down once.
export function scoreMemory(
  run: typeof initialMemory,
  digits: string,
  answer: string,
) {
  const hit = digits.split("").reverse().join("") === answer;
  return {
    completed: run.completed + 1,
    length: hit
      ? Math.min(maxLength, run.length + 1)
      : Math.max(2, run.length - Number(run.missedLast)),
    missedLast: !hit && !run.missedLast,
    span: hit ? Math.max(run.span, run.length) : run.span,
    correct: run.correct + Number(hit),
  };
}
