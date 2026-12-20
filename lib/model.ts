import { modelChoice, type ModelChoice } from "./models";
import { z } from "zod";
import type { Grade } from "ts-fsrs";

export const kinds = [
  "Recall",
  "Reasoning",
  "Application",
  "Connections",
] as const;
const line = (limit: number) => z.string().trim().min(1).max(limit);
export const question = z.strictObject({
  question: line(800),
  answer: line(2400),
  keyPoints: z.array(line(400)).min(1).max(8),
  type: z.enum(kinds),
  tags: z.array(line(48)).min(1).max(6),
  excerpt: z.string().trim().max(600),
  warning: z.string().trim().max(500),
});
export const deck = z.strictObject({
  title: line(140),
  cards: z.array(question).min(1).max(100),
});
export type Question = z.infer<typeof question>;
export type Scheduler = Awaited<
  ReturnType<typeof import("./schedule").scheduler>
>;
export type Memory = ReturnType<Scheduler["newCard"]>;
export type Item = Question & {
  topicIds?: string[];
  id: string;
  source: string;
  status: "draft" | "active" | "suspended";
  memory: Memory;
  added: string;
};
export type Source = {
  topicIds?: string[];
  id: string;
  title: string;
  hash: string;
  created: string;
  stored: boolean;
  count: number;
  method: "cards" | "text" | "link" | "lesson";
};
export type Challenge = {
  question: string;
  concept: string;
  type: Question["type"];
  choices: string[];
  correct: number;
  explanation: string;
};
export type Topic = {
  custom?: boolean;
  id: string;
  name: string;
  aliases: string[];
};
export type Connection = {
  from: string;
  to: string;
  note: string;
  card?: string;
};
export type Plan = {
  model?: ModelChoice;
  opening?: string;
  chatChapters?: number[];
  topicId?: string | null;
  subject?: string;
  suggestions?: string[];
  id: string;
  topic: string;
  chapters: string[];
  warmup?: Challenge; // Absent for plans that start from scratch.
  completed: {
    text: string;
    missed: string[];
    score: number;
    saved: number;
  }[];
  lesson?: { text: string; questions: Challenge[] };
};
export type Event = {
  id: string;
  card: string;
  at: string;
  grade: Grade;
  fresh: boolean;
};
export type RecordEntry = Event & {
  before: Memory;
  after: Memory;
  log: ReturnType<Scheduler["review"]>["revlog"];
  retention: number;
};
export const preferences = z.object({
  tutorModel: modelChoice.optional(),
  quizModel: modelChoice.optional(),
  gradingModel: modelChoice.optional(),
  limit: z.number().int().min(0).max(50),
  retention: z.number().int().min(75).max(97),
  theme: z.enum(["system", "light", "dark"]),
  zone: line(80).refine((x) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: x });
      return true;
    } catch {
      return false;
    }
  }),
});
const result = z.enum(["correct", "partial", "incorrect"]);
const target = z.union([
  z.strictObject({ card: z.uuid() }),
  z.strictObject({ plan: z.uuid() }),
  z.strictObject({ topic: z.uuid() }),
]);
export type Attempt = {
  id: string;
  at: string;
  topicIds: string[];
  mode: "choice" | "written" | "lesson" | "practice";
  grade: z.infer<typeof result>;
  card?: string;
  concept?: string;
};
export type Collection = {
  attempts: Attempt[];
  topics: Topic[];
  connections: Connection[];
  plans: Plan[];
  settings: z.infer<typeof preferences>;
  cards: Item[];
  sources: Source[];
};
export type Snapshot = Collection & {
  revision: string;
  history: Event[];
  email: string;
  ai: boolean;
  defaultModel?: string;
  local: boolean;
  retention: number | null;
  intervals: Record<string, number[]>;
  now: string;
};
export function empty(zone: string): Collection {
  return {
    attempts: [],
    topics: [],
    connections: [],
    plans: [],
    settings: { limit: 5, retention: 90, theme: "system", zone },
    cards: [],
    sources: [],
  };
}
export type Exchange = { question: string; reply: string; model: string };
const pick = z.number().int().min(0).max(3);
const topicName = line(48).refine(
  (s) => !s.includes(","),
  "Use a single name without commas.",
);
export const action = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("editTopic"),
    id: z.uuid(),
    name: topicName,
    aliases: z.array(topicName).max(64),
  }),
  z.object({ op: z.literal("mergeTopic"), id: z.uuid(), into: z.uuid() }),
  z.object({ op: z.literal("deleteTopic"), id: z.uuid() }),
  z.object({
    op: z.literal("connect"),
    id: z.uuid(),
    to: z.uuid(),
    note: line(180),
  }),
  z.object({ op: z.literal("disconnect"), id: z.uuid(), to: z.uuid() }),
  z.object({
    op: z.literal("recordQuiz"),
    id: z.uuid(),
    from: target,
    mode: z.enum(["choice", "written", "practice"]),
    grade: result,
    concept: line(48).optional(),
  }),
  z.object({
    op: z.literal("practice"),
    from: target,
    recent: z.array(line(800)).max(8),
    missed: z.array(line(48)).max(2),
  }),
  z.object({
    op: z.literal("plan"),
    topic: line(6000),
    model: modelChoice.optional(),
    instant: z.boolean().optional(),
    beginner: z.boolean().optional(),
  }),
  z.object({
    op: z.literal("askTutor"),
    id: z.uuid(),
    chapter: z.int().min(0).max(4),
    question: line(6000),
    model: modelChoice.optional(),
  }),
  z.object({
    op: z.literal("lessonQuiz"),
    id: z.uuid(),
  }),
  z.object({
    op: z.literal("chatHistory"),
    id: z.uuid(),
    chapter: z.int().min(0).max(4),
  }),
  z.object({
    op: z.literal("clearChat"),
    id: z.uuid(),
    chapter: z.int().min(0).max(4),
  }),
  z.object({ op: z.literal("lesson"), id: z.uuid(), warmup: pick.optional() }),
  z.object({
    op: z.literal("finishLesson"),
    id: z.uuid(),
    answers: z.array(z.object({ pick, keep: z.boolean() })).length(2),
  }),
  z.object({ op: z.literal("deletePlan"), id: z.uuid() }),
  z.object({ op: z.literal("settings"), settings: preferences }),
  z.object({
    op: z.literal("grade"),
    reviewId: z.uuid().optional(),
    id: z.uuid(),
    grade: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  }),
  z.object({ op: z.literal("choices"), ids: z.array(z.uuid()).min(1).max(5) }),
  z.object({ op: z.literal("assess"), id: z.uuid(), answer: line(2400) }),
  z.object({ op: z.literal("undo"), id: z.uuid() }),
  z.object({
    op: z.literal("edit"),
    id: z.uuid(),
    card: question.extend({ tags: z.array(line(48)).max(6) }),
  }),
  z.object({
    op: z.enum([
      "approve",
      "toggle",
      "remove",
      "forget",
      "regenerate",
      "source",
    ]),
    id: z.uuid(),
  }),
  z.object({ op: z.literal("cards"), deck }),
  z.object({
    op: z.literal("generate"),
    text: line(90000),
    title: z.string().trim().max(140),
    store: z.boolean(),
    link: z.boolean(),
  }),
  z.object({ op: z.enum(["clear", "export"]) }),
]);
export type Action = z.infer<typeof action>;
export class Problem extends Error {
  readonly _tag = "Problem";
}
export const normalized = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const formatters = new Map<string, Intl.DateTimeFormat>();
export function day(time: Date | string, zone: string) {
  if (!formatters.has(zone))
    formatters.set(zone, new Intl.DateTimeFormat("sv-SE", { timeZone: zone }));
  const formatter = formatters.get(zone);
  if (!formatter) throw new Problem("Unknown time zone.");
  return formatter.format(new Date(time));
}
export function queue(data: Collection, history: Event[], now: Date) {
  const { zone, limit } = data.settings;
  const today = day(now, zone);
  const used = history.filter(
    (e) => e.fresh && day(e.at, zone) === today,
  ).length;
  const active = data.cards.filter((c) => c.status === "active");
  const due = active
    .filter((c) => c.memory.reps && new Date(c.memory.dueAt) <= now)
    .sort((a, b) => +new Date(a.memory.dueAt) - +new Date(b.memory.dueAt));
  const fresh = active
    .filter((c) => !c.memory.reps)
    .slice(0, Math.max(0, limit - used));
  return { due, fresh, all: [...due, ...fresh] };
}
export function interval(seconds: number) {
  for (const [size, suffix] of [
    [86400, "d"],
    [3600, "h"],
    [60, "m"],
  ] as const)
    if (seconds >= size) return Math.round(seconds / size) + suffix;
  return "<1m";
}
