import { z } from "zod";
import { Problem, type WorkoutDetail, type Exercise } from "./types";
import { provider } from "./provider";
const optional = z.number().nullish();
const workout = z.object({
  id: z.string().min(1),
  title: z.string(),
  start_time: z.iso.datetime({ offset: true }),
  end_time: z.iso.datetime({ offset: true }),
  exercises: z.array(
    z.object({
      title: z.string(),
      sets: z.array(
        z.object({
          type: z.string(),
          reps: optional,
          weight_kg: optional,
          duration_seconds: optional,
          distance_meters: optional,
        }),
      ),
    }),
  ),
});
// Only accept workout primitives from a file. Derive totals on the server
// exactly as for the live integration. Never store notes or the raw file.
export const workoutFile = z
  .array(
    workout
      .extend({
        id: z.string().regex(/^csv-\d{10,15}$/),
        title: z.string().max(400),
        exercises: z
          .array(
            z.object({
              title: z.string().trim().min(1).max(400),
              sets: z
                .array(
                  z.object({
                    type: z.string().trim().min(1).max(50),
                    reps: z.int().nonnegative().max(100000).optional(),
                    weight_kg: z.number().min(-100000).max(100000).optional(),
                    duration_seconds: z
                      .number()
                      .nonnegative()
                      .max(864000)
                      .optional(),
                    distance_meters: z
                      .number()
                      .nonnegative()
                      .max(10000000)
                      .optional(),
                  }),
                )
                .min(1),
            }),
          )
          .min(1),
      })
      .refine(
        (w) =>
          w.id === "csv-" + Date.parse(w.start_time) &&
          Date.parse(w.end_time) >= Date.parse(w.start_time),
      ),
  )
  .min(1)
  .max(12000)
  .refine((list) => new Set(list.map((w) => w.id)).size === list.length);
export type WorkoutFile = z.infer<typeof workoutFile>;

const page = z.object({
  page: z.number().int(),
  page_count: z.number().int().nonnegative(),
  workouts: z.array(workout),
});
export function summarise(w: z.infer<typeof workout>): WorkoutDetail {
  const minutes = (Date.parse(w.end_time) - Date.parse(w.start_time)) / 60000;
  if (minutes < 0)
    throw new Problem("Hevy returned an invalid workout duration.", 502);
  let sets = 0,
    volume = 0,
    reps = 0;
  const detail: Exercise[] = w.exercises.map((ex) => ({
    name: ex.title,
    sets: ex.sets.map((set) => {
      sets++;
      reps += set.reps ?? 0;
      volume += Math.max(0, set.weight_kg ?? 0) * (set.reps ?? 0);
      return {
        type: set.type,
        kg: set.weight_kg ?? undefined,
        reps: set.reps ?? undefined,
        seconds: set.duration_seconds ?? undefined,
        meters: set.distance_meters ?? undefined,
      };
    }),
  }));
  return {
    id: w.id,
    title: w.title || "Workout",
    start: w.start_time,
    minutes,
    sets,
    volume,
    reps,
    exercises: detail.length,
    detail,
  };
}
// A complete snapshot incorporates edits and deletions. Never replace history with a partial page set.
export async function workouts(apiKey: string) {
  const entries = new Map<string, WorkoutDetail>();
  const signal = AbortSignal.timeout(105000);
  let total: number | undefined;
  const changed = () =>
    new Problem("Hevy history changed during sync. Try again.", 409);
  async function get(n: number) {
    const response = await provider(
      "Hevy",
      "https://api.hevyapp.com/v1/workouts?page=" + n + "&pageSize=10",
      { headers: { "api-key": apiKey } },
      signal,
    );
    const parsed = page.safeParse(response);
    if (!parsed.success)
      throw new Problem(
        "Unexpected response from Hevy. No workouts were changed.",
        502,
      );
    const data = parsed.data;
    total ??= data.page_count;
    if (
      data.page !== n ||
      total !== data.page_count ||
      (!data.workouts.length && total > 1)
    )
      throw changed();
    for (const item of data.workouts) {
      if (entries.has(item.id)) throw changed();
      entries.set(item.id, summarise(item));
    }
  }
  await get(1);
  for (let i = 2; i <= (total ?? 0); i += 4) {
    await Promise.all(
      Array.from({ length: Math.min(4, (total ?? 0) - i + 1) }, (_, j) =>
        get(i + j),
      ),
    );
  }
  return [...entries.values()].sort(
    (a, b) => Date.parse(b.start) - Date.parse(a.start),
  );
}

// Newest first, including edits and deletions. Keep only the latest change to
// each workout even if it moved across pages while the request was running.
const events = z.object({
  page: z.number().int().positive(),
  page_count: z.number().int().nonnegative(),
  events: z.array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("updated"), workout }),
      z.object({ type: z.literal("deleted"), id: z.string().min(1) }),
    ]),
  ),
});
export async function workoutChanges(key: string, since: Date) {
  const items = new Map<string, WorkoutDetail | null>();
  let count: number | undefined;
  const stop = AbortSignal.timeout(30000);
  for (let i = 1; i <= (count ?? 1); i++) {
    const query = new URLSearchParams({
      since: since.toISOString().slice(0, 19) + "Z",
      page: String(i),
      pageSize: "10",
    });
    const parsed = events.safeParse(
      await provider(
        "Hevy",
        "https://api.hevyapp.com/v1/workouts/events?" + query,
        { headers: { "api-key": key } },
        stop,
      ),
    );
    if (
      !parsed.success ||
      parsed.data.page !== i ||
      (count != null && parsed.data.page_count !== count) ||
      (!parsed.data.events.length && parsed.data.page_count > 1)
    )
      throw new Problem(
        "Hevy’s changes couldn’t be read. Refresh to retry.",
        502,
      );
    count = parsed.data.page_count;
    for (const event of parsed.data.events) {
      const id = event.type === "updated" ? event.workout.id : event.id;
      if (!items.has(id))
        items.set(
          id,
          event.type === "updated" ? summarise(event.workout) : null,
        );
    }
  }
  return items;
}

export async function fetchWorkout(key: string, id: string) {
  const parsed = workout.safeParse(
    await provider(
      "Hevy",
      "https://api.hevyapp.com/v1/workouts/" + encodeURIComponent(id),
      { headers: { "api-key": key } },
    ),
  );
  if (!parsed.success || parsed.data.id !== id)
    throw new Problem("The requested Hevy session is not available.", 502);
  return summarise(parsed.data);
}
