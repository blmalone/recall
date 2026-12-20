import { useState } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { accuracy, byTopic, understanding } from "../lib/understanding";
import { day, type Attempt, type Topic } from "../lib/model";
import { fmt, type Props } from "./client";
import { More } from "./more";

function Trail({ answers }: { answers: Attempt[] }) {
  return (
    <span className="trail">
      <span className="sr-only">Recent results, oldest first</span>
      {answers.map((a) => (
        <i key={a.id} title={a.grade} data-grade={a.grade}>
          <span className="sr-only">{a.grade} </span>
        </i>
      ))}
    </span>
  );
}
function Guide() {
  return (
    <details className="guide">
      <summary>How levels work</summary>
      <p>
        Your last 10 graded answers count. A partial answer earns half credit.
        Reveals, warm-ups and daily reviews stay separate.
      </p>
      <p>
        Fewer than four answers means “Getting started”. Below 60% means “Needs
        practice”. At 60% or above you’re “Developing”. “Strong” takes at least
        80% across two days and three different questions or concepts.
      </p>
      <p>
        Each mark is one answer, newest on the right. Green means correct, blue
        means partial and red means missed. Quiz results are a guide to what to
        study next.
      </p>
    </details>
  );
}
export function TopicProgress({ data }: Pick<Props, "data">) {
  const [all, show] = useState(false);
  const started = new Set([
    ...data.plans.map((p) => p.topicId),
    ...data.cards.flatMap((c) =>
      c.status === "active" ? (c.topicIds ?? []) : [],
    ),
  ]);
  const list = byTopic(data).filter((l) => l.total || started.has(l.topic.id));
  const zone = data.settings.zone;
  return (
    <section className="understanding">
      <div className="row">
        <h2>Topic understanding</h2>
        <a className="link" href="#library/topics">
          Topics <ArrowRight />
        </a>
      </div>
      {list.length === 0 ? (
        <p>
          Start a lesson to track your first topic.{" "}
          <a href={data.ai ? "#learn" : "#import"} className="link">
            {data.ai ? "Ask your tutor" : "Import questions"}
          </a>
        </p>
      ) : (
        <>
          {list
            .slice(0, all ? undefined : 6)
            .map(({ topic, level, recent, score, total }) => {
              const last = recent.at(-1);
              const plan = data.plans.find((p) => p.topicId === topic.id);
              return (
                <a
                  key={topic.id}
                  className="level-row"
                  href={"#library/topics/" + topic.id}
                >
                  <div>
                    <b>{topic.name}</b>
                    <small>
                      {last
                        ? total + " graded · " + fmt(last.at, zone)
                        : plan
                          ? plan.completed.length +
                            " of " +
                            plan.chapters.length +
                            " lessons"
                          : "No quiz results yet"}
                    </small>
                  </div>
                  <Trail answers={recent} />
                  <span className="level" data-level={level}>
                    {level}
                  </span>
                  <b className="percentage">
                    {score === null ? "—" : score + "%"}
                  </b>
                  <ChevronRight />
                </a>
              );
            })}
          {list.length > 6 && (
            <button type="button" className="link" onClick={() => show(!all)}>
              {all ? "Show fewer" : "All " + list.length + " topics"}
            </button>
          )}
          <Guide />
        </>
      )}
    </section>
  );
}

export function TopicEvidence({ data, run, topic }: Props & { topic: Topic }) {
  const zone = data.settings.zone;
  const attempts = data.attempts.filter((a) => a.topicIds.includes(topic.id));
  const { score, level, total, recent, revisit } = understanding(
    attempts,
    zone,
  );
  const history = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const key = day(a.at, zone);
    const group = history.get(key) ?? [];
    group.push(a);
    history.set(key, group);
  }
  const cards = data.cards.filter(
    (c) => c.topicIds?.includes(topic.id) && c.status === "active",
  );
  const missed = [
    ...new Set(
      revisit
        .map((a) => a.concept ?? cards.find((c) => c.id === a.card)?.question)
        .filter(Boolean),
    ),
  ].slice(0, 3);
  return (
    <div className="evidence">
      <div className="row">
        <h3>
          {level}
          {score !== null && " · " + score + "%"}
        </h3>
        <Trail answers={recent} />
      </div>
      <small>
        {total
          ? (total > 10 ? "Last 10 of " : "") +
            total +
            " graded " +
            (total === 1 ? "answer" : "answers") +
            " · " +
            history.size +
            " study " +
            (history.size === 1 ? "day" : "days")
          : "Take a quiz to start tracking your understanding."}
      </small>
      {missed.length > 0 && (
        <div className="missed">
          <b>Worth revisiting</b>
          {missed.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </div>
      )}
      <div className="quiz-actions">
        {data.ai && (
          <More run={run} revision={data.revision} from={{ topic: topic.id }} />
        )}
        {cards.length > 0 && (
          <a href={"#quiz/" + topic.id} className="link">
            Quiz saved questions <ArrowRight />
          </a>
        )}
      </div>
      {data.ai && (
        <small>
          Topic quizzes use OpenAI to write two fresh questions from this topic,
          relevant cards and recent results.
        </small>
      )}
      {!!total && (
        <>
          <details>
            <summary>Quiz history</summary>
            {[...history].reverse().map(([date, group]) => (
              <div key={date} className="history-line">
                <time>
                  {fmt(date, "UTC", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </time>
                <small>{group.length} graded</small>
                <b>{accuracy(group)}%</b>
              </div>
            ))}
          </details>
          <Guide />
        </>
      )}
    </div>
  );
}
