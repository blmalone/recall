import { dayAt, shift } from "../lib/calendar";
import { workingSets } from "../lib/training";
import type { Dashboard, WorkoutDetail, Exercise } from "../lib/types";

export function backup() {
  return {
    formatVersion: 2,
    habits: [
      { id: "books", name: "Read", createdAt: "2026-02-01T00:00:00Z" },
      { id: "walk", name: "Walk" },
    ],
    intervals: [
      {
        habitId: "books",
        startDate: "2026-02-01",
        requiredNumberOfCompletionsPerDay: 10,
      },
    ],
    completions: [
      {
        id: "a",
        habitId: "books",
        date: "2026-03-02T01:30:00.000Z",
        timezoneOffsetInMinutes: -300,
        amountOfCompletions: 12,
        note: "discard this test note",
      },
      {
        id: "b",
        habitId: "walk",
        date: "2026-03-01T23:30:00.000Z",
        timezoneOffsetInMinutes: 60,
        amountOfCompletions: 1,
      },
    ],
  };
}
export function exampleWorkout(date: string): WorkoutDetail {
  return {
    id: `test-${date}`,
    title: "Upper body",
    start: `${date}T13:00:00Z`,
    minutes: 55,
    sets: 2,
    volume: 720,
    reps: 16,
    exercises: 1,
    detail: [
      {
        name: "Bench press",
        sets: [
          { type: "warmup", kg: 40, reps: 8 },
          { type: "normal", kg: 50, reps: 8 },
        ],
      },
    ],
  };
}

export function sampleSets(title: string, index: number): Exercise[] {
  const names =
    title === "Legs & core"
      ? ["Squat (Barbell)", "Leg Extension", "Calf Raise"]
      : title === "Full body"
        ? ["Pull Up", "Goblet Squat"]
        : ["Bench press", "Overhead Press", "Pull Up"];
  return names.map((name, n) => {
    const kg =
      name === "Pull Up"
        ? undefined
        : (name.includes("Squat") ? 90 : n === 0 ? 50 : 30) -
          Math.floor(index / 10) * 2.5 +
          (index % 3 === 1 ? 2.5 : 0);
    return {
      name,
      sets: [
        { type: "warmup", kg: kg ? kg * 0.8 : undefined, reps: 8 },
        { type: "normal", kg, reps: 8 - (index % 4) },
        { type: "normal", kg, reps: 6 - (index % 3) },
      ],
    };
  });
}
export function sample(): Dashboard {
  const today = dayAt(new Date(), "America/New_York");
  const status = {
    synced: new Date().toISOString(),
    connected: true,
    revision: "b459cba5-cd6d-463c-abd6-54f8eafcadcb",
  };
  const data: Dashboard = {
    email: "demo@example.org",
    settings: { zone: "America/New_York", weight: "kg" },
    secureSetup: true,
    sources: { hevy: status, oura: status, habitkit: status },
    habits: [],
    ring: {},
    workouts: [],
  };
  data.habits = [
    "Morning walk",
    "Meditate",
    "Read",
    "Journaling",
    "Mobility",
    "Hydration",
    "Outside",
    "Piano",
  ].map((name, i) => ({ name, id: `h${i}`, values: {} }));
  for (let i = 0; i < 120; i++) {
    const day = shift(today, -i);
    if (i !== 5) {
      const level = Math.round(
        7 * Math.sin(i * 0.83) + 4 * Math.sin(i * 5.33) + 3 * Math.cos(i * 3),
      );
      data.ring[day] = {
        hrv: 64 + level,
        sleep: 445 + level * 4 + Math.round(18 * Math.cos(i * 3.1)),
        sleepScore: 82 + level,
        rhr: 54 - Math.round(level * 0.47),
        readiness: 85 + level,
        stress: 85 + level * 4,
        activity: 75 + level,
        steps: 8462 + level * 360,
        nonWear: i === 7 ? 890 : 55,
        ...(i % 3 === 1 ? { ringWorkouts: 1 } : {}),
        respiration: 14.3,
        deep: 86 + level,
        rem: 110 + level,
      };
    }
    if (i % 3 === 1 || i % 5 === 3) {
      const { detail: _, ...w } = exampleWorkout(day);
      const title = ["Legs & core", "Upper body", "Full body"][i % 3];
      const detail = sampleSets(title, data.workouts.length);
      const sets = detail.flatMap((ex) => ex.sets);
      data.workouts.push({
        ...w,
        title,
        lifts: workingSets(detail),
        exercises: detail.length,
        volume: sets.reduce((n, set) => n + (set.kg ?? 0) * (set.reps ?? 0), 0),
        reps: sets.reduce((n, set) => n + (set.reps ?? 0), 0),
        sets: sets.length,
      });
    }
    data.habits.forEach((h, j) => {
      if ((i * 7 + j * 11) % 13 >= (j + i) % 8)
        h.values[day] = j === 2 ? 15 : 1;
    });
  }
  return data;
}

// Matched lifts on alternating weeks and three shorter nights before one
// of them. Reversals are intentional, so the chart has counterexamples.
export function discoverySample(today: string) {
  const ring: Dashboard["ring"] = {};
  const workouts: WorkoutDetail[] = [];
  const sessions: Record<string, WorkoutDetail[]> = {};
  for (let age = 0; age < 396; age++) {
    const date = shift(today, -age);
    const phase = age % 14;
    const cycle = Math.floor(age / 14);
    const low = phase === 0;
    const late = phase === 5 || phase === 11;
    const short = phase >= 1 && phase <= 3;
    const change = [-2, -1, -3, -2, -1, 1, -2][cycle % 7];
    ring[date] = {
      readiness: low ? 72 : 84,
      bedtime: late ? 25 : -55,
      sleep: (short ? 390 : 450) + (age % 9) - 4,
      hrv: 72 + (late ? change * 6 : 0) + (age % 4),
      rhr: (low || phase === 13 ? 55 : 51) + (age % 2),
    };
    if (phase % 7 || age === 0) continue;
    const workout = exampleWorkout(date);
    workout.detail[0].sets[1].reps = low ? 8 + change : 8;
    workout.lifts = workingSets(workout.detail);
    workouts.push(workout);
    sessions[date] = [workout];
  }
  return { ring, workouts, sessions };
}
