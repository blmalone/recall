import {
  ArrowRight,
  Clock3,
  ChevronRight,
  BookOpen,
  Layers,
  Check,
  CalendarDays,
  ArrowUpRight,
  ListChecks,
} from "lucide-react";
import { day, queue, type Snapshot } from "../lib/model";
import { TopicProgress } from "./understanding";
import { accuracy } from "../lib/understanding";
import { fmt, days } from "./client";

function counts(d: Snapshot) {
  const map = new Map<string, number>();
  for (const h of [...d.history, ...d.attempts]) {
    const key = day(h.at, d.settings.zone);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return map;
}
function activity(d: Snapshot) {
  const zone = d.settings.zone;
  const rows: {
    date: string;
    title: string;
    sub: string;
    href: string;
    review: boolean;
  }[] = [];
  const sessions = new Map<string, typeof d.history>();
  for (const h of d.history) {
    const key = day(h.at, zone);
    const list = sessions.get(key) ?? [];
    list.push(h);
    sessions.set(key, list);
  }
  for (const events of sessions.values())
    rows.push({
      date: events[events.length - 1].at,
      title: "Daily review",
      review: true,
      sub:
        events.length +
        " reviewed · " +
        Math.round(
          (events.filter((e) => e.grade !== 1).length / events.length) * 100,
        ) +
        "% recalled",
      href: "#progress",
    });
  const quizzes = new Map<string, typeof d.attempts>();
  for (const a of d.attempts) {
    // Keep a multi-topic answer together so it appears just once.
    const key = [day(a.at, zone), ...[...a.topicIds].sort()].join("/");
    const group = quizzes.get(key) ?? [];
    group.push(a);
    quizzes.set(key, group);
  }
  const names = new Map(d.topics.map((t) => [t.id, t.name]));
  for (const group of quizzes.values()) {
    const last = group[group.length - 1];
    const topics = last.topicIds;
    rows.push({
      date: last.at,
      title:
        topics
          .map((id) => names.get(id))
          .filter(Boolean)
          .join(" · ") || "Quiz practice",
      sub:
        group.length +
        (group.length === 1 ? " answer" : " answers") +
        " · " +
        accuracy(group) +
        "% score",
      href: topics.length === 1 ? "#library/topics/" + topics[0] : "#progress",
      review: false,
    });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}
export function Today({
  data: d,
  start,
}: {
  data: Snapshot;
  start: () => void;
}) {
  const { due, fresh, all } = queue(d, d.history, new Date(d.now)),
    zone = d.settings.zone;
  const recent = activity(d).slice(0, 4);
  const nextPlan = d.plans.find((p) => p.completed.length < p.chapters.length);
  const hasCards = d.cards.some((c) => c.status === "active");
  const quiz = hasCards && (
    <a className="quiz-link" href="#quiz">
      <ListChecks /> Quiz me
    </a>
  );
  const week = days(d, 7),
    totals = counts(d),
    values = week.map((date) => totals.get(date) || 0);
  const count = values.reduce((a, b) => a + b, 0);
  const drafts = d.cards.filter((c) => c.status === "draft").length;
  const next = d.cards
    .filter((c) => c.status === "active" && c.memory.reps)
    .map((c) => new Date(c.memory.dueAt).getTime())
    .sort((a, b) => a - b)[0];
  return (
    <>
      <div className="title">
        <h1>Today</h1>
        <span>
          <CalendarDays />
          {fmt(d.now, zone, { weekday: "long", month: "long", day: "numeric" })}
        </span>
      </div>
      <section className="hero">
        <h2>
          {all.length
            ? "Daily review"
            : !hasCards && d.ai
              ? "Ready to learn?"
              : !d.cards.length
                ? "Your first review"
                : "All caught up"}
        </h2>
        {all.length ? (
          <>
            <div className="stats">
              <div>
                <strong>{due.length}</strong>Reviews due
              </div>
              <div>
                <strong>{fresh.length}</strong>New questions
              </div>
              <div>
                <strong>
                  {Math.max(
                    1,
                    Math.ceil((due.length * 25 + fresh.length * 40) / 60),
                  )}
                  <small> min</small>
                </strong>
                Estimated time
              </div>
            </div>
            <div className="study-actions">
              <button type="button" className="primary start" onClick={start}>
                Start review <ArrowRight />
              </button>
              {quiz}
            </div>
          </>
        ) : (
          <>
            <p>
              {!hasCards && d.ai
                ? "Ask a question, explore an idea or test yourself."
                : !d.cards.length
                  ? "Start with your own notes or questions."
                  : drafts && !d.ai
                    ? drafts + " questions awaiting approval."
                    : next
                      ? "Next review " +
                        new Date(next).toLocaleString("en-US", {
                          timeZone: zone,
                          dateStyle: "medium",
                          timeStyle: "short",
                        }) +
                        "."
                      : "No questions due right now."}
            </p>
            <div className="study-actions">
              <a
                className="primary"
                href={d.ai ? "#learn" : drafts ? "#library/drafts" : "#import"}
              >
                {d.ai
                  ? "Ask your tutor"
                  : drafts
                    ? "Review drafts"
                    : "Import questions"}{" "}
                <ArrowRight />
              </a>
              {quiz}
            </div>
          </>
        )}
      </section>
      {nextPlan ? (
        <div className="topic-row">
          <a href={"#learn/" + nextPlan.id}>
            <BookOpen />
            <div>
              <small>
                Continue learning · Lesson {nextPlan.completed.length + 1} of{" "}
                {nextPlan.chapters.length}
              </small>
              <b>{nextPlan.topic}</b>
            </div>
          </a>
          <a className="link" href={d.ai ? "#learn" : "#library/plans"}>
            {d.ai ? "Learn a topic" : "My plans"}
          </a>
        </div>
      ) : (
        (d.ai || d.plans.length > 0) && (
          <a href={d.ai ? "#learn" : "#library/plans"} className="topic-row">
            <BookOpen />
            <b>{d.ai ? "Learn a topic" : "Your topics"}</b>
            <ArrowRight />
          </a>
        )
      )}
      <div className="below">
        <section>
          <div className="row">
            <h2>Recent activity</h2>
            <a className="link" href="#progress">
              Progress <ArrowRight />
            </a>
          </div>
          {recent.length ? (
            recent.map((r) => {
              const review = r.review;
              const Icon = review ? Check : BookOpen;
              return (
                <a
                  key={r.href + r.date + r.title}
                  className="activity"
                  href={r.href}
                >
                  <span className={"tile " + (review ? "mint" : "")}>
                    <Icon />
                  </span>
                  <div>
                    <b>{r.title}</b>
                    <small>{r.sub}</small>
                  </div>
                  <time>
                    {day(r.date, zone) === week[6]
                      ? "Today"
                      : day(r.date, zone) === week[5]
                        ? "Yesterday"
                        : fmt(r.date, zone)}
                  </time>
                  <ChevronRight />
                </a>
              );
            })
          ) : (
            <p>Your quiz results and daily reviews will appear here.</p>
          )}
        </section>
        <section className="week">
          <div className="row">
            <h2>Last 7 days</h2>
            <a className="link" aria-label="View progress" href="#progress">
              <ArrowUpRight />
            </a>
          </div>
          <div className="bars">
            {week.map((date, i) => (
              <div key={date} title={date + " · " + values[i] + " answers"}>
                <span>
                  <i
                    style={{
                      height: (100 * values[i]) / Math.max(1, ...values) + "%",
                    }}
                  />
                </span>
                {fmt(date, "UTC", { weekday: "short" }).slice(0, 1)}
              </div>
            ))}
          </div>
          <div className="fact">
            <Layers />
            Questions answered<b>{count}</b>
          </div>
          <div className="fact">
            <Clock3 />
            Active days<b>{values.filter(Boolean).length} of 7</b>
          </div>
        </section>
      </div>
    </>
  );
}
export function Progress({ data: d }: { data: Snapshot }) {
  const totals = counts(d),
    dates = days(d, 126),
    next = days(d, 7, true);
  const topics = new Map<string, number>();
  const active = d.cards.filter((c) => c.status === "active");
  for (const c of active)
    for (const tag of c.tags) topics.set(tag, (topics.get(tag) || 0) + 1);
  const accuracy = d.history.filter((e) => !e.fresh);
  const workload = next.map(
    (date, i) =>
      active.filter(
        (c) =>
          c.memory.reps &&
          (i === 0
            ? day(c.memory.dueAt.toString(), d.settings.zone) <= date
            : day(c.memory.dueAt.toString(), d.settings.zone) === date),
      ).length,
  );
  return (
    <>
      <h1>Progress</h1>
      <TopicProgress data={d} />
      <h2>Daily review</h2>
      <div className="stats overview">
        <div>
          <strong>{active.filter((c) => c.memory.reps).length}</strong>Concepts
          studied
        </div>
        <div>
          <strong>
            {accuracy.length
              ? Math.round(
                  (accuracy.filter((e) => e.grade > 1).length * 100) /
                    accuracy.length,
                ) + "%"
              : "—"}
          </strong>
          Recall accuracy
        </div>
        <div>
          <strong>{d.retention === null ? "—" : d.retention + "%"}</strong>
          Estimated retention
        </div>
      </div>
      <section className="panel">
        <div className="row">
          <h2>Daily activity</h2>
          <small>Last 18 weeks</small>
        </div>
        <div className="heat">
          {dates.map((date) => {
            const n = totals.get(date) || 0;
            return (
              <span
                key={date}
                title={date + " · " + n + " answers"}
                style={{
                  background: n ? "var(--accent)" : undefined,
                  opacity: n ? Math.min(1, 0.3 + n / 20) : 1,
                }}
              />
            );
          })}
        </div>
        <div className="row">
          <small>{fmt(dates[0], "UTC")}</small>
          <small>Today</small>
        </div>
      </section>
      <div className="below">
        <section>
          <h2>Upcoming reviews</h2>
          {next.map((date, i) => (
            <div className="meter" key={date}>
              <span>{i ? fmt(date, "UTC", { weekday: "long" }) : "Today"}</span>
              <i
                style={{
                  width: (55 * workload[i]) / Math.max(1, ...workload) + "%",
                }}
              />
              <b>{workload[i]}</b>
            </div>
          ))}
        </section>
        <section>
          <h2>Questions by topic</h2>
          {[...topics.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([t, n]) => (
              <div className="fact" key={t}>
                {t}
                <b>{n}</b>
              </div>
            ))}
          {!topics.size && <p>No active questions yet.</p>}
        </section>
      </div>
      <p className="hint">
        Accuracy counts Hard, Good and Easy on repeat reviews. Retention
        estimates how many active, studied questions you could answer now.
        Upcoming counts include overdue reviews today and exclude new questions.
      </p>
    </>
  );
}
