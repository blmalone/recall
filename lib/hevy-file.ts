import Papa from "papaparse";
import { workoutFile, type WorkoutFile } from "./hevy";
import { Problem } from "./types";
import { validDay } from "./calendar";

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
// Hevy prints local clock times. Avoid browser-dependent Date.parse and
// the browser's current zone when interpreting an iPhone export.
function timestampReader(zone: string) {
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const cache = new Map<string, string>();
  return (input: string) => {
    const value = input
      .trim()
      .toLowerCase()
      .replace(/[,\s]+/gu, " ");
    const saved = cache.get(value);
    if (saved) return saved;
    const match =
      /^(\d{1,2} [a-z]+|[a-z]+ \d{1,2}) (\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/.exec(
        value,
      );
    const invalid = () =>
      new Problem(
        "Check the export dates and time zone. Use an English Hevy workout export with month names.",
      );
    if (!match) throw invalid();
    const parts = match[1].split(" ");
    if (!Number(parts[0])) parts.reverse();
    const month = months.indexOf(parts[1].slice(0, 3)) + 1;
    const day =
      match[2] +
      "-" +
      String(month).padStart(2, "0") +
      "-" +
      parts[0].padStart(2, "0");
    let h = Number(match[3]);
    if (match[6]) {
      if (h < 1 || h > 12) throw invalid();
      h = (h % 12) + (match[6] === "pm" ? 12 : 0);
    }
    if (
      !validDay(day) ||
      h > 23 ||
      Number(match[4]) > 59 ||
      Number(match[5] ?? 0) > 59
    )
      throw invalid();
    const local =
      day +
      "T" +
      String(h).padStart(2, "0") +
      ":" +
      match[4] +
      ":" +
      (match[5] ?? "00");
    const wall = Date.parse(local + "Z");
    let instant = wall;
    // Round-trip the zone offset, including daylight saving changes. Fail
    // closed when a nonexistent spring-forward time cannot be represented.
    for (let i = 0; i < 3; i++) {
      const parts = Object.fromEntries(
        clock.formatToParts(instant).map((p) => [p.type, p.value]),
      );
      const actual = Date.UTC(
        +parts.year,
        +parts.month - 1,
        +parts.day,
        +parts.hour,
        +parts.minute,
        +parts.second,
      );
      if (actual === wall) {
        const iso = new Date(instant).toISOString();
        cache.set(value, iso);
        return iso;
      }
      instant += wall - actual;
    }
    throw invalid();
  };
}
function quantity(value: string | undefined, factor = 1) {
  if (!value?.trim()) return;
  const n = Number(value.trim().replace(",", "."));
  if (!Number.isFinite(n))
    throw new Problem(
      "A workout has a nonnumeric set value. Check the original export.",
    );
  return n * factor;
}

export function parseWorkouts(csv: string, zone: string): WorkoutFile {
  const result = Papa.parse<Record<string, string>>(csv, {
    header: true,
    delimiter: ",",
    skipEmptyLines: "greedy",
    transformHeader: (key) => key.trim().toLowerCase(),
  });
  const headers = result.meta.fields ?? [];
  const required = [
    "title",
    "start_time",
    "end_time",
    "exercise_title",
    "set_type",
    "set_index",
    "reps",
    "duration_seconds",
  ];
  const kg = headers.includes("weight_kg"),
    km = headers.includes("distance_km");
  if (
    result.errors.length ||
    required.some((key) => !headers.includes(key)) ||
    kg === headers.includes("weight_lbs") ||
    km === headers.includes("distance_miles") ||
    !result.data.length
  )
    throw new Problem(
      "Choose an unedited Hevy workout CSV with weights and distances.",
    );
  const timestamp = timestampReader(zone);
  const sessions = new Map<string, WorkoutFile[number]>();
  for (const row of result.data) {
    const start = timestamp(row.start_time),
      end = timestamp(row.end_time);
    const id = "csv-" + Date.parse(start);
    const workout = sessions.get(id) ?? {
      id,
      title: row.title,
      start_time: start,
      end_time: end,
      exercises: [],
    };
    if (workout.title !== row.title || workout.end_time !== end)
      throw new Problem(
        "Two workouts have the same start time. Check the export before replacing history.",
      );
    const index = quantity(row.set_index);
    const last = workout.exercises.at(-1);
    if (!last || last.title !== row.exercise_title || index === 0) {
      workout.exercises.push({ title: row.exercise_title, sets: [] });
    }
    const exercise = workout.exercises.at(-1);
    if (!exercise || index == null || !Number.isInteger(index) || index < 0)
      throw new Problem("A workout is missing a set number.");
    exercise.sets.push({
      type: row.set_type.trim().toLowerCase() || "normal",
      weight_kg: kg
        ? quantity(row.weight_kg)
        : quantity(row.weight_lbs, 0.45359237),
      distance_meters: km
        ? quantity(row.distance_km, 1000)
        : quantity(row.distance_miles, 1609.344),
      reps: quantity(row.reps),
      duration_seconds: quantity(row.duration_seconds),
    });
    sessions.set(id, workout);
  }
  const checked = workoutFile.safeParse([...sessions.values()]);
  if (!checked.success)
    throw new Problem(
      "Some workout values or dates are invalid. No changes were made.",
    );
  return checked.data.sort(
    (a, b) => Date.parse(b.start_time) - Date.parse(a.start_time),
  );
}
