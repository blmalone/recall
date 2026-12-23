import { shift } from "./calendar";
import type { Dashboard, Exercise, Lift, Workout } from "./types";

export function exerciseKey(name: string) {
  // Preserve equipment, angles and variations, even when names are similar.
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function stronger(a: Lift, b: Lift) {
  if (a.assisted || b.assisted) {
    if (a.kg !== b.kg) return a.kg < b.kg;
  } else if (a.kg !== b.kg) return a.kg > b.kg;
  return a.reps > b.reps;
}

// Never combine the weight of one set with the reps of another. Cardio,
// timed holds and warm-ups remain in the session detail only.
export function workingSets(exercises: Exercise[]): Lift[] {
  const lifts = new Map<string, Lift>();
  for (const exercise of exercises) {
    const key = exerciseKey(exercise.name);
    if (!key) continue;
    for (const set of exercise.sets) {
      if (set.type === "warmup" || !set.reps || set.reps < 0) continue;
      const kg = set.kg ?? 0;
      const assisted = kg < 0 || /\bassisted\b/.test(key);
      const current = lifts.get(key);
      const candidate: Lift = {
        name: exercise.name.trim(),
        kg: Math.abs(kg),
        reps: set.reps,
        totalReps: (current?.totalReps ?? 0) + set.reps,
        ...(assisted && { assisted: true }),
      };
      if (!current || stronger(candidate, current)) lifts.set(key, candidate);
      else current.totalReps = candidate.totalReps;
    }
  }
  return [...lifts.values()];
}

export type Performance = Lift & { day: string; workout: Workout };
export function exerciseHistory(
  sessions: Record<string, Workout[]>,
  through: string,
) {
  const history = new Map<string, Performance[]>();
  const workouts = Object.entries(sessions)
    .filter(([day]) => day <= through)
    .flatMap(([day, items]) => items.map((workout) => ({ day, workout })))
    .sort((a, b) => Date.parse(b.workout.start) - Date.parse(a.workout.start));
  for (const { day, workout } of workouts) {
    for (const lift of workout.lifts ?? []) {
      const key = exerciseKey(lift.name);
      const logs = history.get(key) ?? [];
      logs.push({ ...lift, day, workout });
      history.set(key, logs);
    }
  }
  return { workouts, history };
}

export function progression(logs: Performance[], through: string) {
  const since = shift(through, -27);
  const daily = new Map<string, Performance>();
  let best = logs[0],
    mostReps = logs[0],
    count = 0;
  for (const entry of logs) {
    const current = daily.get(entry.day);
    if (!current || stronger(entry, current)) daily.set(entry.day, entry);
    if (stronger(entry, best)) best = entry;
    if (entry.totalReps > mostReps.totalReps) mostReps = entry;
    if (entry.day >= since) count++;
  }
  return { best, mostReps, count, daily: [...daily.values()].reverse() };
}

// Only use recognisable resistance exercises. A workout title, cardio warm-up
// or core movement alone cannot assign a day to either group.
const lower =
  /\b(squats?|deadlifts?|rdls?|lunges?|leg (press|extensions?|curls?)|hamstring curls?|calf raises?|hip (thrusts?|abduction|adduction)|glute (bridge|kickback)s?|step ups?)\b/;
const upper =
  /\b(bench press|chest press|incline press|shoulder press|overhead press|military press|pull ?ups?|push ?ups?|chin ?ups?|dips?|lat pull ?downs?|lateral raises?|front raises?|face pulls?|biceps? curls?|hammer curls?|preacher curls?|triceps?|skullcrushers?|chest fly|pec deck|rear delt|(?:seated|cable|bent over|dumbbell|barbell|t bar|machine) rows?|rows?(?= \((?:barbell|dumbbell|cable|machine)\)))\b/;
export function strengthDay(workouts: Workout[]) {
  let legs = false,
    torso = false;
  for (const workout of workouts) {
    for (const lift of workout.lifts ?? []) {
      const name = exerciseKey(lift.name).replaceAll("-", " ");
      legs ||= lower.test(name);
      torso ||= upper.test(name);
    }
  }
  if (legs === torso) return undefined;
  return legs ? 1 : 0;
}

export function trainingDays(
  data: Dashboard,
  sessions: Record<string, Workout[]>,
  today: string,
) {
  const trained: Record<string, number> = {};
  const split: Record<string, number> = {};
  for (const [day, workouts] of Object.entries(sessions)) {
    trained[day] = 1;
    const type = strengthDay(workouts);
    if (type !== undefined) split[day] = type;
  }
  for (const habit of data.habits) {
    if (habit.inverse || !/^(workout|exercise)$/.test(exerciseKey(habit.name)))
      continue;
    const skipped = new Set(habit.skipped);
    // Only explicit values from the export. A log for another habit says
    // nothing about a workout, even on a day when several habits were checked.
    for (const [day, value] of Object.entries(habit.values)) {
      if (
        skipped.has(day) ||
        (habit.start && day < habit.start) ||
        (habit.end && day > habit.end)
      )
        continue;
      if (value > 0) trained[day] = 1;
      else if (day < today) trained[day] ??= 0;
    }
  }
  const ring = data.sources.oura;
  const firstOura = Object.keys(data.ring)
    .filter((day) => (data.ring[day].ringWorkouts ?? 0) > 0)
    .sort()[0];
  for (const [day, row] of Object.entries(data.ring)) {
    if ((row.ringWorkouts ?? 0) > 0) trained[day] = 1;
    if (trained[day] != null || day >= today) continue;
    const covered =
      !ring?.unavailable?.includes("Workouts") &&
      ((ring?.loaded?.includes("Workouts") && ring.from && day >= ring.from) ||
        (firstOura && day >= firstOura));
    if (
      covered &&
      (row.steps ?? 0) > 0 &&
      row.nonWear != null &&
      row.nonWear < 720
    )
      trained[day] = 0;
  }
  return { trained, split };
}
