import type { Journal } from "./journal";
import type { BriefReport } from "./brief";
import type { OverviewSection } from "./overview-order";
import type { Signal } from "./signals";
import type { FocusCheck, WorkRating } from "./focus";
export type Provider = "oura" | "habitkit" | "hevy";
export type Weight = "kg" | "lb";
export const briefScopes = ["history", "journal"] as const;
export type BriefScope = (typeof briefScopes)[number];
export function isBriefScope(value: unknown): value is BriefScope {
  return briefScopes.some((scope) => scope === value);
}
export type Settings = {
  zone: string;
  weight: Weight;
  overviewOrder?: OverviewSection[];
  heightCm?: number;
  weightKg?: number;
};
export type Daily = Partial<Record<Signal, number>>;
export type Ring = Record<string, Daily>;
export type RingActivity = {
  day: string;
  sport: string;
  time?: string;
  elapsed?: number;
  effort?: "easy" | "moderate" | "hard";
  source?: string;
  meters?: number;
  kcal?: number;
};
export type PulseTrace = {
  day: string;
  points: [time: number, bpm: number][];
};
type Coverage = {
  activities?: RingActivity[];
  trace?: PulseTrace;
  loaded?: string[];
  unavailable?: string[];
  pulse?: "loading" | "ready" | "failed";
  pulseTo?: string;
};
export type OuraView = {
  pulseFrom?: string;
  revision: string;
  ring: Ring;
  synced: string;
  from: string;
  full: boolean;
} & Coverage;
type SetLog = {
  type: string;
  kg?: number;
  reps?: number;
  seconds?: number;
  meters?: number;
};
export type Exercise = { name: string; sets: SetLog[] };
// One representative working set and the rep count across working sets.
export type Lift = {
  name: string;
  kg: number;
  reps: number;
  totalReps: number;
  assisted?: boolean;
};
export type Workout = {
  id: string;
  title: string;
  start: string;
  minutes: number;
  sets: number;
  volume: number;
  reps: number;
  exercises: number;
  lifts?: Lift[];
};
export type WorkoutDetail = Workout & { detail: Exercise[] };
export type Habit = {
  id: string;
  name: string;
  unit?: string;
  archived?: boolean;
  inverse?: boolean;
  start?: string;
  end?: string;
  values: Record<string, number>;
  skipped?: string[];
  targets?: { start: string; end?: string; amount: number }[];
};
export type SourceStatus = {
  revision: string;
  synced: string | null;
  connected: boolean;
  notified?: string;
  subscribedUntil?: string;
  archiveDays?: number;
  archiveAt?: string;
  from?: string;
  full?: boolean;
} & Coverage;
export type Dashboard = {
  dailyBrief?: {
    available: boolean;
    enabled: boolean;
    unlimited?: boolean;
    oura?: boolean;
    ouraRevision?: string;
    paused?: boolean;
    scope?: BriefScope;
    saved?: { day: string; report: BriefReport };
  };
  viewTag?: string;
  member?: boolean;
  googleLinked?: boolean;
  passkey?: boolean;
  canInvite?: boolean;
  sharedOura?: boolean;
  email: string;
  settings: Settings;
  secureSetup: boolean;
  delivery?: boolean;
  habitkitShortcut?: boolean;
  habitkitSync?: { backup?: string };
  storeApi?: boolean;
  sources: Partial<Record<Provider, SourceStatus>>;
  ring: Ring;
  workouts: Workout[];
  habits: Habit[];
  journal?: Journal;
  focus?: Record<string, FocusCheck>;
  workRatings?: Record<string, WorkRating>;
};
export class Problem extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function convertKg(value: number, weight: Weight) {
  return weight === "kg" ? value : value / 0.45359237;
}
