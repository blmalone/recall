import { z } from "zod";
import { validDay } from "./calendar";
import { type Habit, Problem } from "./types";
const id = z.string().trim().min(1).max(150);
const day = z
  .string()
  .refine((v) => validDay(v) && v >= "1900-01-01" && v <= "2100-12-31");
const amount = z.number().nonnegative().max(1e12);
export const habitSchema = z
  .array(
    z.strictObject({
      id,
      name: z.string().trim().min(1).max(300),
      unit: z.string().max(60).optional(),
      start: day.optional(),
      end: day.optional(),
      archived: z.boolean().optional(),
      inverse: z.boolean().optional(),
      targets: z
        .array(
          z.strictObject({
            start: day,
            end: day.optional(),
            amount: z.number().positive(),
          }),
        )
        .optional(),
      skipped: z.array(day).optional(),
      values: z.record(day, amount),
    }),
  )
  .min(1)
  .max(2000)
  .refine((rows) => new Set(rows.map((h) => h.id)).size === rows.length);

const backup = z.object({
  intervals: z
    .array(
      z.object({
        habitId: id,
        startDate: z.string(),
        endDate: z.string().nullish(),
        requiredNumberOfCompletionsPerDay: amount.nullish(),
      }),
    )
    .optional(),
  habits: z.array(
    z.object({
      id,
      name: z.string(),
      archived: z.boolean().nullish(),
      isInverse: z.boolean().nullish(),
      unit: z.string().nullish(),
      unitName: z.string().nullish(),
      createdAt: z.string().nullish(),
      archivedAt: z.string().nullish(),
    }),
  ),
  completions: z.array(
    z.object({
      id: id.optional(),
      habitId: id,
      date: z.string(),
      timezoneOffsetInMinutes: z.number().int().min(-840).max(840).nullish(),
      amountOfCompletions: amount.nullish(),
      quantity: amount.nullish(),
      amount: amount.nullish(),
      skipped: z.boolean().optional(),
      isSkipped: z.boolean().optional(),
      completed: z.boolean().nullish(),
    }),
  ),
});
// Preserve the date where the user logged the habit, including while travelling.
function localDate(value: string, offset?: number | null) {
  const label = value.slice(0, 10);
  if (!validDay(label)) throw new Problem("A HabitKit date is invalid.");
  if (value.length === 10 || offset == null) return label;
  const stamp = Date.parse(
    /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`,
  );
  if (!Number.isFinite(stamp))
    throw new Problem("Unrecognized HabitKit timestamp.");
  return new Date(stamp + offset * 60000).toISOString().slice(0, 10);
}
export function habitChanges(current: Habit[], incoming: Habit[]) {
  const next = new Map(incoming.map((h) => [h.id, h]));
  const active = new Map(current.map((h) => [h.id, h]));
  let lost = 0,
    changed = 0;
  for (const h of current) {
    const match = next.get(h.id);
    for (const [d, n] of Object.entries(h.values)) {
      const updated = match?.values[d];
      if (updated == null || updated < n) lost++;
      else if (updated !== n) changed++;
    }
  }
  const total = (hh: Habit[]) =>
    hh.reduce((n, h) => n + Object.keys(h.values).length, 0);
  return {
    lost,
    changed,
    removed: current.filter((h) => !next.has(h.id)).length,
    added: incoming.filter((h) => !active.has(h.id)).length,
    newEntries: incoming.reduce((count, h) => {
      const old = active.get(h.id);
      return (
        count +
        Object.keys(h.values).filter((d) => old?.values[d] === undefined).length
      );
    }, 0),
    entries: total(incoming),
  };
}
export function parseExport(text: string): Habit[] {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Problem("Choose the JSON file from HabitKit’s Export a copy.");
  }
  const parsed = backup.safeParse(json);
  if (!parsed.success)
    throw new Problem(
      "This doesn’t match the HabitKit JSON format. No data was changed.",
    );
  const habits = new Map<string, Habit>();
  for (const row of parsed.data.habits) {
    if (habits.has(row.id))
      throw new Problem("Duplicate habit IDs in the export.");
    habits.set(row.id, {
      id: row.id,
      name: row.name,
      unit: row.unitName || row.unit || undefined,
      archived: row.archived ?? false,
      inverse: row.isInverse ?? false,
      start: row.createdAt ? localDate(row.createdAt) : undefined,
      end: row.archivedAt ? localDate(row.archivedAt) : undefined,
      values: {},
    });
  }
  for (const period of parsed.data.intervals ?? []) {
    const habit = habits.get(period.habitId);
    if (!habit || !period.requiredNumberOfCompletionsPerDay) continue;
    const target = {
      amount: period.requiredNumberOfCompletionsPerDay,
      start: localDate(period.startDate),
      end: period.endDate ? localDate(period.endDate) : undefined,
    };
    habit.targets ??= [];
    habit.targets.push(target);
  }
  for (const habit of habits.values())
    habit.targets?.sort((a, b) => b.start.localeCompare(a.start));
  const seen = new Map<string, string>();
  for (const row of parsed.data.completions) {
    const habit = habits.get(row.habitId);
    if (!habit)
      throw new Problem(
        "A completion is missing its habit. Please export a fresh copy.",
      );
    const date = localDate(row.date, row.timezoneOffsetInMinutes);
    const skip = row.skipped || row.isSkipped;
    const value =
      row.quantity ??
      row.amountOfCompletions ??
      row.amount ??
      (row.completed == null ? undefined : Number(row.completed));
    if (row.id) {
      const key = JSON.stringify([row.habitId, date, !!skip, value]);
      if (seen.get(row.id) === key) continue;
      if (seen.has(row.id))
        throw new Problem("The export includes conflicting completion IDs.");
      seen.set(row.id, key);
    }
    if (skip) {
      habit.skipped ??= [];
      habit.skipped.push(date);
      continue;
    }
    if (value == null)
      throw new Problem("A HabitKit quantity is missing. No data was changed.");
    if (habit.values[date] !== undefined && habit.values[date] !== value)
      throw new Problem(
        "Conflicting totals for one habit on the same day. Export a fresh copy.",
      );
    habit.values[date] = value;
  }
  const result = habitSchema.safeParse([...habits.values()]);
  if (!result.success)
    throw new Problem(
      "No usable HabitKit backup found. Check the habit names and dates.",
    );
  return result.data;
}

export function latestHabitDay(habits: Habit[]) {
  let latest: string | undefined;
  for (const habit of habits) {
    for (const date of Object.keys(habit.values)) {
      if (!latest || date > latest) latest = date;
    }
  }
  return latest;
}
