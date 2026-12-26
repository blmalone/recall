// Read-only historical scores. New check-ins live in the journal.
export const memoryRounds = 8;
export const focusTests = ["matching", "memory", "reaction"] as const;
export type FocusTest = (typeof focusTests)[number];
export type FocusInput = "touch" | "mouse" | "keyboard";
type Entry = { recorded: string; revision: string };
type Reading = Entry & { input: FocusInput; alertness: number };
export type FocusCheck = {
  reaction?: Reading & {
    reaction: number;
    taps: number;
    slow: number;
    missed: number;
    early: number;
  };
  matching?: Reading & { matches: number; errors: number };
  memory?: Reading & { span: number; correct: number };
};
export type WorkRating = { score: number } & Entry;
export type FocusTarget = {
  day: string;
  test: FocusTest | "work";
  revision: string;
};

function testForMetric(metric: string): FocusTest | undefined {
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
