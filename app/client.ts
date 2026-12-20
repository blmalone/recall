import type { Snapshot, Action } from "../lib/model";
export type Stream = { show: (text: string) => void; signal: AbortSignal };
export type Run = (
  action: Action,
  stream?: Stream,
) => Promise<
  (Snapshot & { turn?: import("../lib/model").Exchange }) | undefined
>;
export type Props = { data: Snapshot; run: Run };
export const go = (page: string) => {
  location.hash = page;
};
export async function request(
  action?: Action,
  revision?: string,
  signal?: AbortSignal,
  show?: Stream["show"],
) {
  const res = await fetch("/api/recall", {
    method: action ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers: {
      ...(show && { Accept: "application/x-ndjson" }),
      ...(action?.op === "recordQuiz" && { "X-Recall-Delta": "score" }),
      ...(action && {
        "Content-Type": "application/json",
        "X-Recall-Revision": revision || "",
      }),
      "X-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: action && JSON.stringify(action),
  });
  if (
    res.headers.get("content-type")?.includes("application/x-ndjson") &&
    res.body
  ) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "",
      displayed = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw Error("Connection lost. Reload before retrying.");
      const lines = (buffer + value).split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.result) {
          if (event.status !== 200)
            throw Error(event.result.error || "Unable to save. Please reload.");
          return event.result;
        }
        if (typeof event.delta === "string") displayed += event.delta;
        else if (typeof event.text === "string") displayed = event.text;
        else continue;
        show?.(displayed);
      }
    }
  }
  const result = await res.json();
  if (res.status === 401) {
    if (action) location.reload();
    return result;
  }
  if (!res.ok) throw new Error(result.error || "Could not save. Try again.");
  return result;
}
// A connection can drop after PostgreSQL commits. Confirm by ID before asking
// the learner to retry. Never automatically repeat a paid model request.
export async function saveStudy(
  action: Extract<Action, { op: "grade" | "recordQuiz" }>,
  current: Snapshot,
): Promise<Snapshot> {
  try {
    const result = await request(action, current.revision);
    if (result.attempt)
      return {
        ...current,
        revision: result.revision,
        attempts: [...current.attempts, result.attempt],
      };
    return result;
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof SyntaxError))
      throw error;
    const latest = (await request().catch(() => undefined)) as
      Snapshot | undefined;
    if (!latest?.revision)
      throw Error(
        "Couldn’t confirm this save. Reconnect and reload before continuing.",
      );
    const saved =
      action.op === "grade"
        ? latest.history.at(-1)?.id === action.reviewId && !!action.reviewId
        : latest.attempts.some((a) => a.id === action.id);
    if (saved) return latest;
    if (latest.revision !== current.revision)
      throw Error("Your library changed. Reload before continuing.");
    throw Error("Your score wasn’t saved. Please try again.");
  }
}

export const fmt = (
  date: string,
  zone: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
) => new Date(date).toLocaleDateString("en-US", { timeZone: zone, ...options });
export function days(data: Snapshot, count: number, forward = false) {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: data.settings.zone,
  }).format(new Date(data.now));
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(today) + (forward ? i : i - count + 1) * 86400000)
      .toISOString()
      .slice(0, 10),
  );
}
