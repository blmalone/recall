import { useScore } from "./use-score";
import { More } from "./more";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  X,
  ListChecks,
  PenLine,
  LoaderCircle,
} from "lucide-react";
import { Choices } from "./choices";
import type { Choice, Feedback } from "../lib/quiz";
import { byQuestionType, type Item } from "../lib/model";
import { go, request, type Props } from "./client";
import { Answer } from "./review";

type Prompt = { card: Item; choices?: Choice[] };
type Result = Feedback["grade"] | "revealed";
function shuffle<T>(input: T[]) {
  const result = input.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
const labels = {
  correct: "Correct",
  partial: "Partly correct",
  incorrect: "Not quite",
  revealed: "Answer revealed",
};

export function Quiz({
  data,
  run,
  initialTopic,
}: Props & { initialTopic?: string }) {
  const score = useScore(run);
  const [topic, setTopic] = useState(
    () => data.topics.find((t) => t.id === initialTopic)?.name ?? "",
  );
  const [round, setRound] = useState<Prompt[]>([]);
  const [scores, setScores] = useState<Result[]>([]);
  const [answer, setAnswer] = useState("");
  const [picked, pick] = useState<number>();
  const [result, setResult] = useState<{ grade: Result; feedback: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => () => current.current?.abort(), []);
  useEffect(() => {
    if (result) feedback.current?.focus({ preventScroll: true });
    if (result) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [result]);

  const active = data.cards.filter((c) => c.status === "active");
  const topics = Array.from(new Set(active.flatMap((c) => c.tags))).sort();
  const pool = active.filter((c) => !topic || c.tags.includes(topic));
  const index = scores.length;
  const prompt = round[index];
  const count = Math.min(pool.length, 5);

  async function task(work: (signal: AbortSignal) => Promise<void>) {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setError("");
    setBusy(true);
    try {
      await work(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      current.current = null;
      setBusy(false);
    }
  }

  function start(multiple: boolean) {
    // Draw a varied round, then lead with the most approachable card in it.
    const cards = shuffle(pool).slice(0, count).sort(byQuestionType);
    void task(async (signal) => {
      const choices: Choice[][] | undefined = multiple
        ? (
            await request(
              { op: "choices", ids: cards.map((c) => c.id) },
              data.revision,
              signal,
            )
          ).choices
        : undefined;
      setRound(
        cards.map((card, i) => ({
          card,
          choices: choices && shuffle(choices[i]),
        })),
      );
      window.scrollTo(0, 0);
    });
  }

  function checkAnswer() {
    if (!answer.trim() || !data.ai || result) return;
    void task(async (signal) => {
      const outcome: Feedback = await request(
        { op: "assess", id: prompt.card.id, answer },
        data.revision,
        signal,
      );
      setResult(outcome);
      void score.record({
        mode: "written",
        from: { card: prompt.card.id },
        grade: outcome.grade,
      });
    });
  }

  function next() {
    if (!result) return;
    setScores([...scores, result.grade]);
    setAnswer("");
    pick(undefined);
    setResult(undefined);
    setError("");
    window.scrollTo(0, 0);
  }

  return (
    <>
      <div className="row reviewbar">
        <span>Practice quiz</span>
        {prompt && (
          <span>
            {index + 1} of {round.length}
          </span>
        )}
        <button
          type="button"
          aria-label="Exit quiz"
          onClick={() => go("today")}
        >
          <X />
        </button>
      </div>
      <div className="track">
        <i
          style={{
            width: round.length ? (100 * index) / round.length + "%" : "0%",
          }}
        />
      </div>
      {!round.length ? (
        <section className="quiz-setup stack">
          <h1>Quiz me</h1>
          {!active.length ? (
            <>
              <p>Approve a question to start practising.</p>
              <a className="primary" href="#import">
                Import questions
              </a>
            </>
          ) : (
            <>
              <label>
                Topic
                <select
                  disabled={busy}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                >
                  <option value="">All topics</option>
                  {topics.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <p>
                {count} {count === 1 ? "question" : "questions"} from your
                library. Practice leaves your review schedule unchanged.
              </p>
              {data.ai && (
                <button
                  className="quiz-mode"
                  type="button"
                  disabled={busy || !count}
                  onClick={() => start(true)}
                >
                  <ListChecks />
                  <span>
                    Multiple choice
                    <small>Choose the best explanation and see why.</small>
                  </span>
                  <ArrowRight />
                </button>
              )}
              <button
                className="quiz-mode"
                type="button"
                disabled={busy || !count}
                onClick={() => start(false)}
              >
                <PenLine />
                <span>
                  Written answer
                  <small>
                    {data.ai
                      ? "Explain it in your own words for AI feedback."
                      : "Write your answer, then compare it with the key points."}
                  </small>
                </span>
                <ArrowRight />
              </button>
              {busy && (
                <p role="status">
                  <LoaderCircle className="spin" /> Preparing choices…
                </p>
              )}
              {data.ai && (
                <small>
                  Multiple choice sends the selected cards to OpenAI once.
                  Checking a written answer sends that answer and its card. API
                  charges may apply. Recall saves grades without your written
                  answers. Reveals don’t count.
                </small>
              )}
            </>
          )}
        </section>
      ) : !prompt ? (
        <div className="summary">
          <Check />
          <h1>Quiz complete</h1>
          <p>
            {scores.filter((x) => x === "correct").length} correct ·{" "}
            {scores.filter((x) => x === "partial").length} partial ·{" "}
            {scores.filter((x) => x === "incorrect").length} missed ·{" "}
            {scores.filter((x) => x === "revealed").length} revealed
          </p>
          {data.ai && (
            <More
              revision={data.revision}
              run={run}
              from={{
                card: (
                  round.find((_, i) => scores[i] === "incorrect") ?? round[0]
                ).card.id,
              }}
            />
          )}
          <button
            type="button"
            className="primary"
            onClick={() => {
              setScores([]);
              setRound([]);
            }}
          >
            New quiz <ArrowRight />
          </button>
          <a className="link" href="#progress">
            View topic progress
          </a>
          <a className="link" href="#today">
            Back to Today
          </a>
        </div>
      ) : (
        <>
          <article className="quiz-item" key={prompt.card.id}>
            <span className="meta">
              {prompt.card.type} · {prompt.card.tags.join(" / ")}
            </span>
            <h1>{prompt.card.question}</h1>
            {prompt.choices ? (
              <Choices
                shown={!!result}
                options={prompt.choices.map((c) => c.text)}
                correct={prompt.choices.findIndex((c) => c.correct)}
                picked={picked}
                onPick={(i) => {
                  const choice = prompt.choices?.[i];
                  if (!choice) return;
                  pick(i);
                  void score.record({
                    mode: "choice",
                    from: { card: prompt.card.id },
                    grade: choice.correct ? "correct" : "incorrect",
                  });
                  setResult({
                    grade: choice.correct ? "correct" : "incorrect",
                    feedback: choice.why,
                  });
                }}
              />
            ) : !result ? (
              <label>
                Your answer
                <textarea
                  disabled={busy}
                  rows={5}
                  maxLength={2400}
                  placeholder="Explain your reasoning…"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                />
              </label>
            ) : (
              answer && <blockquote>{answer}</blockquote>
            )}
            {result && (
              <div
                ref={feedback}
                className="quiz-feedback"
                tabIndex={-1}
                role="status"
              >
                <h2>{labels[result.grade]}</h2>
                {result.feedback && <p>{result.feedback}</p>}
                <h3>Model answer</h3>
                <Answer card={prompt.card} />
                {result.grade !== "revealed" && (
                  <small>
                    AI feedback can be wrong. Check it against the key points.
                  </small>
                )}
              </div>
            )}
          </article>
        </>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {prompt && (
        <footer className="quiz-footer">
          {score.failed ? (
            <button type="button" onClick={score.retry}>
              Retry saving score
            </button>
          ) : result ? (
            <button
              className="primary"
              type="button"
              disabled={score.saving}
              onClick={next}
            >
              {index + 1 === round.length ? "Finish quiz" : "Next question"}{" "}
              <ArrowRight />
            </button>
          ) : (
            <>
              {!prompt.choices && data.ai && (
                <button
                  className="primary"
                  type="button"
                  disabled={busy || !answer.trim()}
                  onClick={checkAnswer}
                >
                  {busy ? "Checking…" : "Check answer"} <ArrowRight />
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                className={data.ai ? "link" : "primary"}
                onClick={() => {
                  setError("");
                  setResult({ grade: "revealed", feedback: "" });
                }}
              >
                Reveal answer
              </button>
            </>
          )}
        </footer>
      )}
    </>
  );
}
