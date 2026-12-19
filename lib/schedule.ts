import { DefaultScheduler, type Grade } from "ts-fsrs";
import {
  queue,
  Problem,
  type Item,
  type Collection,
  type Event,
  type Scheduler,
  type RecordEntry,
} from "./model";

export function scheduler(retention: number) {
  return DefaultScheduler({
    version: "FSRS-7",
    desiredRetention: retention / 100,
    enableFuzz: false,
    enableShortTerm: true,
  });
}
export function restore(c: Item) {
  const m = c.memory;
  return {
    ...m,
    dueAt: new Date(m.dueAt),
    lastReviewAt: m.lastReviewAt ? new Date(m.lastReviewAt) : null,
  };
}
export function rate(
  s: Scheduler,
  c: Item,
  grade: Grade,
  now: Date,
  retention: number,
): RecordEntry {
  const before = restore(c);
  const { card, revlog } = s.review({ card: before, grade, now });
  c.memory = card;
  return {
    id: crypto.randomUUID(),
    card: c.id,
    at: now.toISOString(),
    grade,
    fresh: !before.reps,
    before,
    after: card,
    log: revlog,
    retention,
  };
}
export function metrics(
  s: Scheduler,
  data: Collection,
  history: Event[],
  now: Date,
) {
  const intervals: Record<string, number[]> = {};
  for (const c of queue(data, history, now).all) {
    intervals[c.id] = Array.from(
      s.preview({ card: restore(c), now }),
      (r) => (+r.card.dueAt - +now) / 1000,
    );
  }
  const learned = data.cards.filter(
    (c) => c.memory.lastReviewAt && c.status === "active",
  );
  const sum = learned.reduce((total, item) => {
    const card = restore(item);
    if (!card.lastReviewAt) return total;
    return (
      total +
      s.model.forgettingCurve(card, s.chrono.difference(card.lastReviewAt, now))
    );
  }, 0);
  return {
    intervals,
    retention: learned.length ? Math.round((100 * sum) / learned.length) : null,
  };
}
export function revert(item: Item, event: RecordEntry, id: string) {
  if (event.id !== id || event.card !== item.id)
    throw new Problem("Only your latest review can be undone.");
  item.memory = event.before;
}
