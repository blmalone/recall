import { useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import type { Plan } from "../lib/model";
import { go, type Props, type Run } from "./client";
import { More } from "./more";
import { Tutor } from "./tutor";
import { Practice } from "./choices";

type Controls = { busy: boolean; run: Run };
export function Learn({
  data,
  run,
  busy,
  id,
}: Props & { id?: string; busy: boolean }) {
  const [topic, setTopic] = useState("");
  const [beginner, setBeginner] = useState(true);
  const plan = data.plans.find((p) => p.id === id);
  return (
    <div className="narrow learn">
      {plan ? (
        <>
          <a className="link" href="#learn">
            <ArrowLeft /> All topics
          </a>
          {plan.lesson ? (
            <Lesson
              key={plan.completed.length}
              plan={plan}
              revision={data.revision}
              ai={data.ai}
              lesson={plan.lesson}
              run={run}
              busy={busy}
            />
          ) : (
            <Outline
              revision={data.revision}
              plan={plan}
              run={run}
              busy={busy}
              ai={data.ai}
            />
          )}
          <button
            className="link danger"
            type="button"
            disabled={busy}
            onClick={async () => {
              if (
                confirm(
                  "Delete this plan and its lessons? Saved questions and reviews will stay in your library.",
                ) &&
                (await run({ op: "deletePlan", id: plan.id }))
              )
                go("learn");
            }}
          >
            Delete plan
          </button>
        </>
      ) : (
        <>
          <h1>{data.ai ? "Learn a topic" : "Your topics"}</h1>
          {data.ai && (
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                const result = await run({ op: "plan", topic, beginner });
                if (result && location.hash === "#learn")
                  go("learn/" + result.plans[0].id);
              }}
            >
              <label>
                What would you like to understand?
                <input
                  type="text"
                  maxLength={180}
                  required
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Why do markets have bubbles?"
                />
              </label>
              <fieldset className="starting-level">
                <legend>Where should we start?</legend>
                <label>
                  <input
                    type="radio"
                    name="level"
                    checked={beginner}
                    onChange={() => setBeginner(true)}
                  />
                  <span>
                    Teach me from scratch
                    <small>Start with the basics. No opening quiz.</small>
                  </span>
                </label>
                <label>
                  <input
                    type="radio"
                    name="level"
                    checked={!beginner}
                    onChange={() => setBeginner(false)}
                  />
                  <span>
                    Test my understanding
                    <small>Use a warm-up question to set the pace.</small>
                  </span>
                </label>
              </fieldset>
              <button
                type="submit"
                className="primary"
                disabled={busy || !topic.trim()}
              >
                Create plan <ArrowRight />
              </button>
              <small>
                Your plan includes 3–5 short lessons. OpenAI uses your topic
                {!beginner && ", related questions you’ve studied"} and practice
                results. AI can make mistakes and uses API credit.
              </small>
            </form>
          )}
          {data.plans.length > 0 && (
            <section>
              <h2>Learning plans</h2>
              {data.plans.map((p) => (
                <a key={p.id} className="topic-row" href={"#learn/" + p.id}>
                  <div>
                    <b>{p.topic}</b>
                    <small>
                      {p.completed.length} of {p.chapters.length} lessons
                      complete
                    </small>
                  </div>
                  {p.completed.length === p.chapters.length ? (
                    <Check aria-label="Complete" />
                  ) : (
                    <ArrowRight />
                  )}
                </a>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Outline({
  revision,
  plan,
  run,
  busy,
  ai,
}: Controls & { revision: string; plan: Plan; ai: boolean }) {
  const [pick, setPick] = useState<number>();
  const index = plan.completed.length;
  const done = index === plan.chapters.length;
  const previous = plan.completed.at(-1);
  return (
    <div className="stack">
      <h1>{plan.topic}</h1>
      <span className="meta">
        {done
          ? "Plan complete"
          : index + " of " + plan.chapters.length + " lessons complete"}
      </span>
      <ol className="chapters">
        {plan.chapters.map((title, i) => {
          const lesson = plan.completed[i];
          return (
            <li key={title} aria-current={i === index ? "step" : undefined}>
              {lesson ? (
                <details>
                  <summary>
                    {title} · {lesson.score}/2
                  </summary>
                  <p className="reading">{lesson.text}</p>
                  {ai && (
                    <Tutor
                      id={plan.id}
                      chapter={i}
                      revision={revision}
                      busy={busy}
                    />
                  )}
                </details>
              ) : (
                title
              )}
            </li>
          );
        })}
      </ol>
      {previous && (
        <p role="status">
          Last lesson · {previous.score} of 2 correct · {previous.saved} saved
          for daily review.
          {!done &&
            previous.missed.length > 0 &&
            " We’ll revisit " + previous.missed.join(" and ") + "."}
        </p>
      )}
      {done ? (
        <a className="primary" href="#today">
          Back to Today <ArrowRight />
        </a>
      ) : ai ? (
        <>
          {!index && plan.warmup && (
            <Practice
              label="Warm-up"
              item={plan.warmup}
              pick={pick}
              onPick={setPick}
            />
          )}
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={async () => {
              if (await run({ op: "lesson", id: plan.id, warmup: pick }))
                window.scrollTo(0, 0);
            }}
          >
            {index
              ? "Next lesson"
              : plan.warmup && pick === undefined
                ? "Skip warm-up and start"
                : "Start lesson"}{" "}
            <ArrowRight />
          </button>
        </>
      ) : (
        <p>Enable OpenAI to generate the next lesson.</p>
      )}
      {ai && previous && <More revision={revision} from={{ plan: plan.id }} />}
    </div>
  );
}

function Lesson({
  plan,
  revision,
  ai,
  lesson,
  run,
  busy,
}: Controls & {
  plan: Plan;
  revision: string;
  ai: boolean;
  lesson: NonNullable<Plan["lesson"]>;
}) {
  const [quizzing, setQuizzing] = useState(false);
  const [first, setFirst] = useState<{ pick: number; keep: boolean }>();
  const [pick, setPick] = useState<number>();
  const [keep, setKeep] = useState(true);
  const index = first ? 1 : 0;
  const count = Number(keep) + Number(first?.keep ?? false);
  const chapter = plan.completed.length;
  return (
    <div className="stack">
      <span className="meta">
        Lesson {chapter + 1} of {plan.chapters.length} · {plan.topic}
      </span>
      <h1>{plan.chapters[chapter]}</h1>
      <p className="reading">{lesson.text}</p>
      {ai && (
        <Tutor
          id={plan.id}
          chapter={chapter}
          revision={revision}
          busy={busy}
          start={
            quizzing
              ? undefined
              : async (discussion) => {
                  if (
                    !discussion.length ||
                    (await run({ op: "lessonQuiz", id: plan.id, discussion }))
                  )
                    setQuizzing(true);
                }
          }
        />
      )}
      {(quizzing || !ai) && (
        <Practice
          advance={quizzing || !!first}
          label={"Question " + (index + 1) + " of 2"}
          item={lesson.questions[index]}
          pick={pick}
          onPick={setPick}
        />
      )}
      {pick !== undefined && (
        <>
          <label className="check">
            <input
              type="checkbox"
              disabled={busy}
              checked={keep}
              onChange={(e) => setKeep(e.target.checked)}
            />
            Add this question to daily review
          </label>
          <button
            className="primary"
            type="button"
            disabled={busy}
            onClick={async () => {
              if (!first) {
                setFirst({ pick, keep });
                setPick(undefined);
                setKeep(true);
              } else if (
                await run({
                  op: "finishLesson",
                  id: plan.id,
                  answers: [first, { pick, keep }],
                })
              )
                window.scrollTo(0, 0);
            }}
          >
            {!first
              ? "Next question"
              : count
                ? "Finish & save " +
                  count +
                  " question" +
                  (count === 1 ? "" : "s")
                : "Finish lesson"}{" "}
            <ArrowRight />
          </button>
        </>
      )}
    </div>
  );
}
