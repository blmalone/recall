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

// A full rolling year plus the preceding reference month. Bedtime crosses
// midnight. Two out of every six HRV readings are low, on adjacent dates.
export function patternSample(today: string) {
  const ring: Dashboard["ring"] = {};
  const ratings: Record<string, number> = {};
  for (let age = 0; age < 395; age++) {
    const d = shift(today, -age);
    const late = age % 4 === 0;
    ring[d] = {
      bedtime: late ? 20 : -45,
      wakeTime: late ? 440 : 435,
      sleep: late ? 372 : age % 4 === 3 ? 466 : 450,
      steps: age % 3 === 1 ? 11000 : 7000,
      nonWear: 45,
      rhr: age % 3 === 1 ? 48 : 52,
      hrv: age % 6 < 2 ? 55 : 80,
    };
    if (age % 5 !== 0) ratings[d] = late ? 1 : 2;
  }
  return { ring, ratings };
}
