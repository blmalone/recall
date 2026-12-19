import type { Snapshot, Action } from "../lib/model";
export type Run = (action: Action) => Promise<Snapshot | undefined>;
export type Props = { data: Snapshot; run: Run };
export const go = (page: string) => {
  location.hash = page;
};
export async function request(
  action?: Action,
  revision?: string,
  signal?: AbortSignal,
) {
  const res = await fetch("/api/recall", {
    method: action ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers: {
      ...(action && {
        "Content-Type": "application/json",
        "X-Recall-Revision": revision || "",
      }),
      "X-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: action && JSON.stringify(action),
  });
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
