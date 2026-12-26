import { z } from "zod";
import { days, shift } from "./calendar";

// Self-reported labels. No thresholds, wearable measurements, or scores
// are used to assign a pattern or infer a cause.
export const patterns = {
  window: { label: "Window", hint: "A period of relief", color: "#8de4c5" },
  wave: { label: "Wave", hint: "Symptoms flared", color: "#ffb99d" },
  mixed: { label: "Both", hint: "Relief and a flare", color: "#b6adff" },
  steady: { label: "Neither", hint: "No clear shift", color: "#8794a6" },
} as const;
type Pattern = keyof typeof patterns;
export const patternKeys = Object.keys(patterns) as Pattern[];
export const moods = ["Very low", "Low", "Okay", "Good", "Very good"];
export const clarityLabels = ["Foggy", "Normal", "Sharp"] as const;
export const impactLabels = [
  "None",
  "A little",
  "Some",
  "A lot",
  "Unable to do usual tasks",
];
export const symptoms = {
  anxious: "Anxiety",
  sleep: "Trouble sleeping",
  dizzy: "Dizziness",
  stomach: "Nausea",
  fatigue: "Fatigue",
  sensation: "Shock-like sensations",
  irritable: "Irritability",
  headache: "Headache",
} as const;
export const medication = {
  change: "Dose changed",
  missed: "Missed a dose",
  start: "Started",
  stop: "Stopped",
} as const;
export const questions = [
  "Little interest or pleasure in doing things",
  "Feeling down, depressed, or hopeless",
];
export const frequencies = [
  "Not at all",
  "Several days",
  "More than half the days",
  "Nearly every day",
];
const frequency = z.int().min(0).max(3);
const symptomKeys = Object.keys(symptoms) as (keyof typeof symptoms)[];
export const journalSchema = z
  .strictObject({
    mood: z.int().min(1).max(5).optional(),
    clarity: z.int().min(1).max(3).optional(),
    pattern: z.enum(patternKeys).optional(),
    impact: z.int().min(0).max(4).optional(),
    symptoms: z
      .array(z.enum(symptomKeys))
      .min(1)
      .max(symptomKeys.length)
      .refine((s) => s.length === new Set(s).size)
      .optional(),
    medication: z
      .enum(Object.keys(medication) as (keyof typeof medication)[])
      .optional(),
    note: z.string().trim().min(1).max(280).optional(),
    phq: z.tuple([frequency, frequency]).optional(),
  })
  .refine((record) =>
    Object.values(record).some((value) => value !== undefined),
  );
export type JournalEntry = z.infer<typeof journalSchema>;
export type Journal = Record<
  string,
  { revision: string; recorded: string; entry: JournalEntry }
>;
export const screenScore = (answer: [number, number]) => answer[0] + answer[1];
export function screenHistory(journal: Journal, asOf: string) {
  const history = Object.keys(journal)
    .filter((day) => day <= asOf && journal[day].entry.phq)
    .sort();
  const last = history.at(-1);
  const next = last ? shift(last, 14) : undefined;
  return { history, last, next, due: !next || next <= asOf };
}
export function hasDaily(entry: JournalEntry) {
  return Object.entries(entry).some(
    ([key, value]) => key !== "phq" && value !== undefined,
  );
}

export function journalStats(journal: Journal, dates: string[]) {
  const counts = { window: 0, wave: 0, mixed: 0, steady: 0 };
  let labeled = 0,
    daily = 0,
    affected = 0,
    ratedImpact = 0;
  const changes: string[] = [];
  for (const day of dates) {
    const e = journal[day]?.entry;
    if (!e) continue;
    if (hasDaily(e)) daily++;
    if (e.pattern) {
      counts[e.pattern]++;
      labeled++;
    }
    if (e.impact != null) {
      ratedImpact++;
      if (e.impact >= 3) affected++;
    }
    if (e.medication) changes.push(day);
  }
  return {
    counts,
    labeled,
    daily,
    affected,
    ratedImpact,
    changes,
    total: dates.length,
  };
}

// Use equally spaced calendar periods. Partial weeks/months are clipped.
// The composition of each bar uses all days so gaps remain visible.
export function journalTimeline(journal: Journal, start: string, end: string) {
  const dates = days(start, end);
  const interval =
    dates.length <= 92 ? "day" : dates.length <= 400 ? "week" : "month";
  const groups: string[][] = [];
  for (const date of dates) {
    if (
      !groups.length ||
      interval === "day" ||
      (interval === "week"
        ? new Date(date).getUTCDay() === 1
        : date.endsWith("-01"))
    )
      groups.push([]);
    groups[groups.length - 1].push(date);
  }
  return {
    dates,
    interval,
    groups: groups.map((group) => ({
      start: group[0],
      end: group[group.length - 1],
      dates: group,
      ...journalStats(journal, group),
    })),
    ...journalStats(journal, dates),
  };
}

// Export only observed dates. Optional free text is excluded by default.
// Escaping includes spreadsheet formula prefixes, even after whitespace.
function csvCell(value: string | number | undefined) {
  const s = String(value ?? "");
  return `"${/^\s*[=+@-]/u.test(s) ? "'" : ""}${s.replaceAll('"', '""')}"`;
}
export function journalCsv(
  journal: Journal,
  start: string,
  end: string,
  notes = false,
) {
  const headers = [
    "date",
    "pattern",
    "mood_1_to_5",
    "mental_clarity",
    "impact_0_to_4",
    "symptoms_marked",
    "medication_event",
    "phq2_interest",
    "phq2_mood",
    "phq2_total",
  ];
  if (notes) headers.push("note");
  const rows = [headers.join(",")];
  for (const date of Object.keys(journal).sort()) {
    if (date < start || date > end) continue;
    const e = journal[date].entry;
    const row = [
      date,
      e.pattern && patterns[e.pattern].label,
      e.mood,
      e.clarity && clarityLabels[e.clarity - 1],
      e.impact,
      e.symptoms?.map((k) => symptoms[k]).join(" / "),
      e.medication && medication[e.medication],
      e.phq?.[0],
      e.phq?.[1],
      e.phq && screenScore(e.phq),
    ];
    if (notes) row.push(e.note);
    rows.push(row.map(csvCell).join(","));
  }
  return `${rows.join("\r\n")}\r\n`;
}
