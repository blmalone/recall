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
