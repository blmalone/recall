export type Provider = "oura" | "habitkit" | "hevy";
export type Weight = "kg" | "lb";
export type Settings = {
  zone: string;
  weight: Weight;
  heightCm?: number;
  weightKg?: number;
};
export type Daily = Partial<
  Record<
    | "readiness"
    | "sleepScore"
    | "activity"
    | "sleep"
    | "hrv"
    | "rhr"
    | "meanHeart"
    | "steps"
    | "stress"
    | "restored"
    | "deep"
    | "rem"
    | "light"
    | "awake"
    | "efficiency"
    | "latency"
    | "respiration"
    | "temperature"
    | "activeCalories"
    | "totalCalories"
    | "activeMinutes"
    | "sedentary",
    number
  >
>;
export type Ring = Record<string, Daily>;
// Oura readings belong to the open page only, never to a stored snapshot.
export type OuraView = {
  revision: string;
  ring: Ring;
  synced: string;
  from: string;
  full: boolean;
  stressAvailable: boolean;
};
export type SetLog = {
  type: string;
  kg?: number;
  reps?: number;
  seconds?: number;
  meters?: number;
};
export type Exercise = { name: string; sets: SetLog[] };
export type Workout = {
  id: string;
  title: string;
  start: string;
  minutes: number;
  sets: number;
  volume: number;
  reps: number;
  exercises: number;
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
  from?: string;
  full?: boolean;
  stressAvailable?: boolean;
};
export type Dashboard = {
  email: string;
  settings: Settings;
  secureSetup: boolean;
  sources: Partial<Record<Provider, SourceStatus>>;
  ring: Ring;
  workouts: Workout[];
  habits: Habit[];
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
