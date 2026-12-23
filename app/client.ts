import { Problem, type Provider } from "../lib/types";
import type { Model } from "../lib/metrics";
export type Panel =
  | "oura"
  | "hevy"
  | "habitkit"
  | "settings"
  | "archive"
  | { remove: Provider }
  | { focus: string | null };
export type Controls = {
  model: Model;
  afternoon: boolean;
  reload: () => Promise<boolean>;
  busy: string;
  open: (p: Panel) => void;
  trend: (id: string, date: string) => void;
  sync: (p: Provider, full?: boolean, from?: string) => void;
};
export async function api<T>(
  payload?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/dashboard", {
      cache: "no-store",
      signal,
      ...(payload
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        : {}),
    });
  } catch {
    throw new Problem("Unable to connect. Check your connection and retry.");
  }
  const value = await response.json().catch(() => null);
  if (!response.ok || !value)
    throw new Problem(
      value?.error ?? "The request couldn’t finish. Try again.",
      response.status,
    );
  return value;
}
export function message(error: unknown) {
  return error instanceof Problem
    ? error.message
    : "Something went wrong. Please try again.";
}
export const providers: Provider[] = ["oura", "hevy", "habitkit"];
export const names = { oura: "Oura Ring", hevy: "Hevy", habitkit: "HabitKit" };
export function ago(s: string) {
  const seconds = (Date.now() - Date.parse(s)) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m ago";
  if (seconds < 86400) return Math.floor(seconds / 3600) + "h ago";
  return Math.floor(seconds / 86400) + "d ago";
}
