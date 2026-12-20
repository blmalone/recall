import {
  day,
  normalized,
  Problem,
  type Collection,
  type Attempt,
  type Action,
} from "./model";

type RecordQuiz = Extract<Action, { op: "recordQuiz" }>;
export function recordQuiz(data: Collection, a: RecordQuiz, now: Date) {
  if (data.attempts.some((x) => x.id === a.id)) return;
  const { from, grade, id, mode } = a;
  const attempt: Attempt = {
    id,
    grade,
    mode,
    at: now.toISOString(),
    topicIds: [],
  };
  if (mode === "practice") {
    if (!a.concept || grade === "partial")
      throw new Problem("Invalid practice result.");
    attempt.concept = a.concept;
  } else if (!("card" in from) || (mode === "choice" && grade === "partial"))
    throw new Problem("Invalid quiz result.");
  if ("card" in from) {
    const card = data.cards.find(
      (c) => c.id === from.card && c.status === "active",
    );
    if (!card) throw new Problem("Question no longer available.");
    attempt.card = card.id;
    attempt.topicIds = card.topicIds ?? [];
  } else if ("plan" in from) {
    const plan = data.plans.find((p) => p.id === from.plan);
    if (!plan?.completed.length)
      throw new Problem("Lesson no longer available.");
    if (plan.topicId) attempt.topicIds = [plan.topicId];
  } else {
    if (!data.topics.some((t) => t.id === from.topic))
      throw new Problem("Topic no longer available.");
    attempt.topicIds = [from.topic];
  }
  data.attempts.push(attempt);
}

export function accuracy(answers: Attempt[]) {
  const points = answers.reduce(
    (sum, a) =>
      sum + (a.grade === "correct" ? 1 : a.grade === "partial" ? 0.5 : 0),
    0,
  );
  return answers.length ? Math.round((points * 100) / answers.length) : null;
}

// A repeated question on a single day is weak evidence of lasting understanding.
export function understanding(answers: Attempt[], zone: string) {
  const recent = answers.slice(-10);
  const score = accuracy(recent);
  const days = new Set(recent.map((a) => day(a.at, zone))).size;
  const ideas = new Set(
    recent.map((a) => (a.concept ? normalized(a.concept) : a.card)),
  ).size;
  const level =
    score === null
      ? "Untested"
      : recent.length < 4
        ? "Getting started"
        : score < 60
          ? "Needs practice"
          : score >= 80 && days >= 2 && ideas >= 3
            ? "Strong"
            : "Developing";
  const last = new Map<string, Attempt>();
  for (const a of recent) {
    const key = a.concept ? normalized(a.concept) : a.card;
    if (key) last.set(key, a);
  }
  const revisit = recent
    .filter(
      (a) =>
        a.grade !== "correct" &&
        last.get(a.concept ? normalized(a.concept) : (a.card ?? "")) === a,
    )
    .reverse();
  return { score, level, recent, revisit, total: answers.length, days };
}

export function byTopic(data: Collection) {
  const groups = new Map<string, Attempt[]>();
  for (const a of data.attempts)
    for (const id of a.topicIds) {
      const group = groups.get(id) ?? [];
      group.push(a);
      groups.set(id, group);
    }
  return data.topics
    .map((topic) => ({
      topic,
      ...understanding(groups.get(topic.id) ?? [], data.settings.zone),
    }))
    .sort(
      (a, b) =>
        (b.recent.at(-1)?.at ?? "").localeCompare(a.recent.at(-1)?.at ?? "") ||
        a.topic.name.localeCompare(b.topic.name),
    );
}
export function tutorContext(data: Collection, id?: string | null) {
  if (!id) return;
  const { score, recent, revisit } = understanding(
    data.attempts.filter((a) => a.topicIds.includes(id)),
    data.settings.zone,
  );
  if (!recent.length) return;
  return {
    recentPercent: score,
    gradedAnswers: recent.length,
    revisit: revisit.flatMap((a) => (a.concept ? [a.concept] : [])).slice(0, 3),
  };
}
