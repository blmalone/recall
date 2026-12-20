import {
  normalized,
  Problem,
  type Action,
  type Collection,
  type Topic,
} from "./model";

// Never guess acronyms from initials. User-defined aliases cover other subjects.
const names = [
  ["Reinforcement Learning", "RL"],
  ["Machine Learning", "ML"],
  ["Artificial Intelligence", "AI"],
  ["Natural Language Processing", "NLP"],
  ["Large Language Models", "LLM", "LLMs", "Large Language Model"],
  ["Computer Science", "CS"],
  ["Reinforcement Learning from Human Feedback", "RLHF"],
];
const key = (s: string) =>
  normalized(s)
    .replace(/[-_‐‑–]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || normalized(s);
const known = new Map(
  names.flatMap((group) => group.map((n) => [key(n), group] as const)),
);
export const topicKey = (s: string) => key(known.get(key(s))?.[0] ?? s);
export function displayName(s: string) {
  const clean = s.normalize("NFKC").replace(/\s+/g, " ").trim();
  const name =
    known.get(key(clean))?.[0] ??
    clean
      .split(" ")
      .map((word, i) => {
        if (
          i &&
          /^(a|an|and|as|at|for|from|in|of|on|or|the|to|vs|with)$/i.test(word)
        )
          return word.toLowerCase();
        if (/[a-z][A-Z]/.test(word)) return word;
        return word.slice(0, 1).toUpperCase() + word.slice(1);
      })
      .join(" ");
  return name.length <= 48 ? name : s;
}
const labels = (t: Topic) => [t.name, ...t.aliases];
export function findTopic(topics: Topic[], input: string) {
  const k = topicKey(input);
  return topics.find((t) => labels(t).some((n) => topicKey(n) === k));
}
export function existingPlan(data: Collection, input: string) {
  const topic = findTopic(data.topics, input);
  return data.plans.find(
    (p) =>
      topicKey(p.topic) === topicKey(input) ||
      (topic && p.topicId === topic.id),
  );
}

// Keep the original goal when it is a full question. Short labels use the
// canonical name so that cards, plans and source filters agree.
export function attachPlan(
  data: Collection,
  plan: Collection["plans"][number],
) {
  const goal = plan.topic;
  const specific = goal.length > 48 || /[?,]/.test(goal);
  const label = specific
    ? plan.subject || goal.replaceAll(",", " ").slice(0, 48).trim() || "General"
    : goal;
  const topic = findTopic(data.topics, label) ?? createTopic(data, label);
  plan.topicId = topic.id;
  delete plan.subject;
  if (!specific) plan.topic = topic.name;
}
function createTopic(data: Collection, raw: string) {
  const [name, ...aliases] = known.get(key(raw)) ?? [displayName(raw)];
  const topic: Topic = { id: crypto.randomUUID(), name, aliases };
  data.topics.push(topic);
  return topic;
}

// All writes, including imports, edits, regeneration, lessons and seeds, pass here.
// Card tags remain human-readable for JSON exports and the review interface.
export function indexTopics(data: Collection) {
  for (const plan of data.plans)
    if (plan.topicId === undefined) attachPlan(data, plan);
  const index = new Map(
    data.topics.flatMap((t) => labels(t).map((s) => [topicKey(s), t] as const)),
  );
  const sources = new Map(data.sources.map((s) => [s.id, new Set<string>()]));
  data.connections = data.connections.filter((c) => !c.card);
  const used = new Set(data.plans.map((p) => p.topicId));
  for (const a of data.attempts) for (const id of a.topicIds) used.add(id);
  for (const c of data.cards) {
    const topics = new Set(
      c.tags.map((raw) => {
        const k = topicKey(raw);
        let topic = index.get(k);
        if (!topic) {
          topic = createTopic(data, raw);
          index.set(k, topic);
        }
        return topic;
      }),
    );
    c.tags = Array.from(topics, (t) => t.name);
    c.topicIds = Array.from(topics, (t) => t.id);
    for (const id of c.topicIds) {
      used.add(id);
      sources.get(c.source)?.add(id);
    }
    // Only approved connection questions are evidence. Co-occurrence is not.
    if (
      c.type === "Connections" &&
      c.status !== "draft" &&
      c.topicIds.length === 2
    ) {
      const [from, to] = c.topicIds;
      data.connections.push({ from, to, note: c.question, card: c.id });
    }
  }
  for (const s of data.sources)
    s.topicIds = Array.from(sources.get(s.id) ?? []);
  for (const c of data.connections) {
    used.add(c.from);
    used.add(c.to);
  }
  data.topics = data.topics.filter((t) => used.has(t.id) || t.custom);
}

type Change = Extract<
  Action,
  { op: "editTopic" | "mergeTopic" | "deleteTopic" | "connect" | "disconnect" }
>;
export function changeTopic(data: Collection, a: Change) {
  const get = (id: string) => {
    const t = data.topics.find((t) => t.id === id);
    if (!t) throw new Problem("Topic no longer available.");
    return t;
  };
  const source = get(a.id);
  if (a.op === "connect" || a.op === "disconnect") {
    const other = get(a.to);
    if (source === other) throw new Problem("Choose a different topic.");
    data.connections = data.connections.filter(
      (c) =>
        c.card ||
        !([c.from, c.to].includes(a.id) && [c.from, c.to].includes(a.to)),
    );
    if (a.op === "connect")
      data.connections.push({ from: a.id, to: a.to, note: a.note });
    return;
  }
  const prior = source.name;
  let target: Topic | undefined;
  if (a.op === "editTopic") {
    const aliases = [...a.aliases];
    if (key(a.name) !== key(prior)) aliases.push(prior);
    for (const s of [a.name, ...aliases]) {
      const existing = findTopic(data.topics, s);
      if (existing && existing !== source)
        throw new Problem(
          "That name belongs to " +
            existing.name +
            ". Merge the topics instead.",
        );
    }
    source.custom = true;
    source.name = a.name;
    source.aliases = aliases;
    target = source;
  } else if (a.op === "mergeTopic") {
    target = get(a.into);
    if (target === source) throw new Problem("Choose a different topic.");
    target.custom = true;
    target.aliases.push(...labels(source));
  }
  if (target) {
    const seen = new Set([key(target.name)]);
    target.aliases = target.aliases.filter((s) => {
      if (seen.has(key(s))) return false;
      seen.add(key(s));
      return true;
    });
    if (target.aliases.length > 64)
      throw new Problem("Keep up to 64 aliases per topic.");
  }
  if (target !== source) data.topics = data.topics.filter((t) => t !== source);
  for (const c of data.cards)
    c.tags = c.tags.flatMap((s) =>
      s !== prior ? [s] : target ? [target.name] : [],
    );
  for (const p of data.plans)
    if (p.topicId === source.id) {
      p.topicId = target?.id ?? null;
      if (target && p.topic === prior) p.topic = target.name;
    }
  for (const a of data.attempts) {
    a.topicIds = [
      ...new Set(
        a.topicIds.flatMap((id) =>
          id !== source.id ? [id] : target ? [target.id] : [],
        ),
      ),
    ];
    if (!a.topicIds.length) delete a.concept;
  }
  const seen = new Set<string>();
  data.connections = data.connections.filter((c) => {
    if (c.card) return false;
    if (c.from === source.id || c.to === source.id) {
      if (!target) return false;
      if (c.from === source.id) c.from = target.id;
      if (c.to === source.id) c.to = target.id;
    }
    const pair = [c.from, c.to].sort().join("/");
    if (c.from === c.to || seen.has(pair)) return false;
    seen.add(pair);
    return true;
  });
}

// Local ranking keeps the feed free to open. A new plan can also supply two
// adjacent subjects in its existing model response.
export function recommendations(data: Collection) {
  const results = new Map<string, { name: string; reason: string }>();
  const topics = new Map(
    data.topics.flatMap((t) => labels(t).map((l) => [topicKey(l), t] as const)),
  );
  const planned = new Set(data.plans.map((p) => p.topicId));
  const titles = new Set(data.plans.map((p) => topicKey(p.topic)));
  function add(label: string, reason: string) {
    const t = topics.get(topicKey(label));
    const name = t?.name ?? displayName(label);
    const k = topicKey(name);
    if (!results.has(k) && !titles.has(k) && !(t && planned.has(t.id)))
      results.set(k, { name, reason });
  }
  for (const p of data.plans) {
    for (const s of p.completed.at(-1)?.missed ?? [])
      add(s, "Revisit from " + p.topic);
    const suggestions =
      p.suggestions ??
      (topicKey(p.topic) === topicKey("RL")
        ? ["Exploration vs Exploitation", "Reward Design"]
        : p.chapters.slice(0, 2));
    for (const s of suggestions) add(s, "From " + p.topic);
  }
  for (const card of data.cards.slice().reverse()) {
    if (card.status !== "active") continue;
    for (const tag of card.tags)
      add(tag, card.memory.reps ? "From your reviews" : "In your library");
  }
  for (const s of [
    "Decision Theory",
    "Causal Inference",
    "Game Theory",
    "Philosophy of Mind",
    "Distributed Systems",
    "Behavioral Economics",
  ])
    add(s, "Explore a new subject");
  return [...results.values()];
}
