import { useState, useRef } from "react";
import {
  ArrowLeft,
  Square,
  ArrowRight,
  ListTree,
  ArrowUp,
  BookOpen,
} from "lucide-react";
import { recommendations, existingPlan } from "../lib/topics";
import { byTopic } from "../lib/understanding";
import { queue, type Plan } from "../lib/model";
import { go, type Props, type Run } from "./client";
import { More } from "./more";
import { ModelPicker } from "./model-picker";
import { RichText } from "./markdown";
import { useReply } from "./use-reply";
import type { ModelChoice } from "../lib/models";
import { Tutor } from "./tutor";
import { Practice } from "./choices";

type Controls = {
  busy: boolean;
  run: Run;
  server?: string;
  initialModel: ModelChoice;
};
export function Learn({
  data,
  run,
  busy,
  id,
}: Props & { id?: string; busy: boolean }) {
  const [topic, setTopic] = useState(
    () => data.topics.find((t) => t.id === id)?.name ?? "",
  );
  const [model, setModel] = useState(data.settings.tutorModel ?? "default");
  const { preview, send, stop } = useReply(run);
  const input = useRef<HTMLTextAreaElement>(null);
  const [guided, setGuided] = useState(false);
  const [offset, setOffset] = useState(0);
  const [beginner, setBeginner] = useState(true);
  const plan = data.plans.find((p) => p.id === id);
  const ideas = !plan && data.ai ? recommendations(data) : [];
  const current = data.plans
    .filter((p) => p.completed.length < p.chapters.length)
    .slice(0, 3);
  const levels = byTopic(data);
  const progress = levels.find((l) => l.topic.id === plan?.topicId);
  const weak = levels
    .filter((l) => l.revisit.length)
    .sort((a, b) => (a.score ?? 100) - (b.score ?? 100))[0];
  const due = queue(data, data.history, new Date(data.now)).all.length;
  const existing = topic.trim() && existingPlan(data, topic);
  return (
    <div className="narrow learn">
      {plan ? (
        <>
          <div className="row lesson-nav">
            <a className="link" href="#learn">
              <ArrowLeft /> Learn
            </a>
            {plan.topicId && (
              <a className="link" href={"#library/topics/" + plan.topicId}>
                {progress && progress.score !== null
                  ? progress.level + " · " + progress.score + "%"
                  : "Topic progress"}{" "}
                <ArrowRight />
              </a>
            )}
          </div>
          {plan.lesson ? (
            <Lesson
              key={plan.completed.length}
              plan={plan}
              server={data.defaultModel}
              initialModel={plan.model ?? data.settings.tutorModel ?? "default"}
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
              server={data.defaultModel}
              initialModel={plan.model ?? data.settings.tutorModel ?? "default"}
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
                  "Delete this plan and its lessons? Saved questions, reviews and topic scores will stay.",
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
          <div className="title">
            <h1>Learn</h1>
            {due ? (
              <a className="link" href="#today">
                {due} ready for review <ArrowRight />
              </a>
            ) : (
              <a className="link" href="#progress">
                My progress <ArrowRight />
              </a>
            )}
          </div>
          {data.ai && (
            <form
              className="ask"
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy || !topic.trim()) return;
                if (existing) return go("learn/" + existing.id);
                input.current?.blur();
                const start = location.hash;
                const result = await (guided ? run : send)({
                  op: "plan",
                  model,
                  topic,
                  beginner: guided ? beginner : true,
                  instant: !guided,
                });
                if (result && location.hash === start)
                  go("learn/" + result.plans[0].id);
              }}
            >
              <div className="ask-box">
                <label htmlFor="goal">What would you like to understand?</label>
                <textarea
                  id="goal"
                  ref={input}
                  rows={2}
                  required
                  disabled={busy}
                  maxLength={6000}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing &&
                      window.matchMedia("(pointer:fine)").matches
                    ) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Ask a question or name a topic…"
                />
                <div className="row controls-row">
                  {existing ? (
                    <span />
                  ) : (
                    <button
                      type="button"
                      aria-label="Guided plan"
                      disabled={busy}
                      aria-pressed={guided}
                      className="guided"
                      onClick={() => setGuided(!guided)}
                    >
                      <ListTree /> <span>Guided plan</span>
                    </button>
                  )}
                  <div className="model-actions">
                    {!existing && (
                      <ModelPicker
                        value={model}
                        disabled={busy}
                        server={data.defaultModel}
                        onChange={setModel}
                      />
                    )}
                    {preview !== undefined ? (
                      <button
                        type="button"
                        aria-label="Stop generating"
                        className="primary"
                        onClick={stop}
                      >
                        <Square />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        aria-label={
                          existing
                            ? "Open existing plan"
                            : guided
                              ? "Create plan"
                              : "Ask tutor"
                        }
                        className="primary"
                        disabled={busy || !topic.trim()}
                      >
                        {existing
                          ? "Open existing plan"
                          : guided
                            ? "Create plan"
                            : null}{" "}
                        <ArrowUp />
                      </button>
                    )}
                  </div>
                </div>
              </div>
              {guided && !existing && (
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
              )}
              <small>
                {guided
                  ? "Plan 3–5 lessons."
                  : "Your chat is saved with the lesson."}{" "}
                OpenAI uses your question
                {guided && !beginner ? ", related cards" : ""} and relevant
                results. API charges apply.
              </small>
            </form>
          )}
          {preview !== undefined ? (
            <section className="reply-preview streaming">
              {preview ? (
                <RichText text={preview} />
              ) : (
                <p role="status">Thinking…</p>
              )}
            </section>
          ) : (
            <>
              {current.length > 0 && (
                <section>
                  <div className="row">
                    <h2>Continue learning</h2>
                    <a href="#library/plans" className="link">
                      All plans <ArrowRight />
                    </a>
                  </div>
                  {current.map((p) => {
                    const level = levels.find((l) => l.topic.id === p.topicId);
                    const index = p.completed.length;
                    return (
                      <a
                        className="topic-row resume"
                        href={"#learn/" + p.id}
                        key={p.id}
                      >
                        <BookOpen />
                        <div>
                          <b>{p.topic}</b>
                          <small>
                            Lesson {index + 1} of {p.chapters.length} ·{" "}
                            {p.chapters[index]}
                          </small>
                          {level && level.score !== null && (
                            <small>
                              {level.level} · {level.score}% on{" "}
                              {level.recent.length} graded{" "}
                              {level.recent.length === 1 ? "answer" : "answers"}
                            </small>
                          )}
                        </div>
                        <ArrowRight />
                      </a>
                    );
                  })}
                </section>
              )}
              {data.ai && <Revisit data={data} run={run} suggestion={weak} />}
              {ideas.length > 0 && (
                <section>
                  <div className="row">
                    <h2>Recommended topics</h2>
                    {ideas.length > 3 && (
                      <button
                        className="link"
                        type="button"
                        onClick={() =>
                          setOffset(offset + 3 >= ideas.length ? 0 : offset + 3)
                        }
                      >
                        Show more
                      </button>
                    )}
                  </div>
                  {ideas.slice(offset, offset + 3).map((idea) => (
                    <button
                      type="button"
                      key={idea.name}
                      className="topic-row idea"
                      disabled={busy}
                      onClick={() => {
                        setTopic(idea.name);
                        input.current?.focus({ preventScroll: true });
                        window.scrollTo(0, 0);
                      }}
                    >
                      <span>
                        <b>{idea.name}</b>
                        <small>{idea.reason}</small>
                      </span>
                      <ArrowRight />
                    </button>
                  ))}
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function Revisit({
  data,
  run,
  suggestion,
}: Props & { suggestion?: ReturnType<typeof byTopic>[number] }) {
  // Keep the quiz open if the suggested topic changes after the first answer.
  const [active, setActive] = useState<typeof suggestion>();
  const weak = active ?? suggestion;
  if (!weak) return null;
  const miss = weak.revisit[0];
  return (
    <section className="refresh" key={weak.topic.id}>
      <div>
        <small>Worth revisiting</small>
        <a href={"#library/topics/" + weak.topic.id}>
          <b>{weak.topic.name}</b>
        </a>
        <p>
          {miss.concept ?? data.cards.find((c) => c.id === miss.card)?.question}
        </p>
      </div>
      <More
        revision={data.revision}
        run={run}
        from={{ topic: weak.topic.id }}
        onOpenChange={(open) => setActive(open ? weak : undefined)}
      />
    </section>
  );
}
function Outline({
  revision,
  initialModel,
  server,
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
                  {i === 0 && plan.opening && (
                    <p className="opening">{plan.opening}</p>
                  )}
                  <RichText text={lesson.text} />
                  {ai && (
                    <Tutor
                      id={plan.id}
                      chapter={i}
                      run={run}
                      initialModel={initialModel}
                      server={server}
                      hasChat={!!plan.chatChapters?.includes(i)}
                      opening={i === 0 ? plan.opening : undefined}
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
      {ai && previous && (
        <More run={run} revision={revision} from={{ plan: plan.id }} />
      )}
    </div>
  );
}

function Lesson({
  plan,
  initialModel,
  server,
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
      {chapter === 0 && plan.opening && (
        <p className="opening">{plan.opening}</p>
      )}
      <RichText text={lesson.text} />
      {ai && (
        <Tutor
          id={plan.id}
          chapter={chapter}
          run={run}
          initialModel={initialModel}
          server={server}
          hasChat={!!plan.chatChapters?.includes(chapter)}
          opening={chapter === 0 ? plan.opening : undefined}
          revision={revision}
          busy={busy}
          start={
            quizzing
              ? undefined
              : async (tailor) => {
                  if (!tailor || (await run({ op: "lessonQuiz", id: plan.id })))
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
