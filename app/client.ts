import { Problem, type Dashboard, type Provider } from "../lib/types";
import type { FolderLink } from "./folder";
import type { Journal } from "../lib/journal";
import type { FocusTest } from "../lib/focus";
import type { Model } from "../lib/metrics";
export type SetupPanel =
  Provider | "settings" | "archive" | { remove: Provider };
export type SetupProps = {
  data: Dashboard;
  busy: boolean;
  close: () => void;
  submit: (
    op: Record<string, unknown> | undefined,
    label: string,
    folder?: FolderLink,
  ) => Promise<void>;
};
export type Panel = SetupPanel | { focus: string | null; test?: FocusTest };
type TrendOptions = {
  period?: "30" | "90" | "365" | "all";
  overlay?: string;
};
export type TrendSelection = TrendOptions & { id: string; date: string };
export type Controls = {
  model: Model;
  afternoon: boolean;
  reload: () => Promise<boolean>;
  recordJournal: (day: string, row: Journal[string] | null) => void;
  busy: string;
  open: (p: Panel) => void;
  trend: (id: string, date: string, options?: TrendOptions) => void;
  sync: (p: Provider, full?: boolean, from?: string) => void;
};
// Tie this tab to its first successful dashboard read. A cookie can change
// in a second tab while a folder import or an edit is still in progress.
let viewTag: string | undefined;
export class SignInRequired extends Problem {
  constructor(public passkey: boolean) {
    super("Sign in to continue.", 401);
  }
}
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
            keepalive:
              typeof payload === "object" &&
              "op" in payload &&
              payload.op === "journal",
            headers: {
              "Content-Type": "application/json",
              ...(viewTag ? { "X-Baseline-View": viewTag } : {}),
            },
            body: JSON.stringify(payload),
          }
        : {}),
    });
  } catch {
    throw new Problem("Unable to connect. Check your connection and retry.");
  }
  const value = await response.json().catch(() => null);
  if (response.status === 401)
    throw new SignInRequired(value?.passkey === true);
  if (!response.ok || !value)
    throw new Problem(
      value?.error ?? "The request couldn’t finish. Try again.",
      response.status,
    );
  if (!payload) {
    if (viewTag && value.viewTag !== viewTag) {
      location.replace("/");
      throw new SignInRequired(false);
    }
    viewTag = value.viewTag;
  }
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
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
