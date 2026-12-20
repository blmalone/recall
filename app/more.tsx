import { useEffect, useRef, useState } from "react";
import type { Action, Challenge } from "../lib/model";
import { useScore } from "./use-score";
import { request, type Run } from "./client";
import { Practice } from "./choices";

type Extra = Extract<Action, { op: "practice" }>;
export function More({
  revision,
  from,
  run,
  onOpenChange,
}: {
  onOpenChange?: (open: boolean) => void;
  run: Run;
  revision: string;
  from: Extra["from"];
}) {
  const score = useScore(run);
  const topic = "topic" in from;
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef<AbortController | null>(null);
  const [questions, setQuestions] = useState<Challenge[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [missed, setMissed] = useState<string[]>([]);
  const [pick, setPick] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => current.current?.abort(), []);

  async function more() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError("");
    try {
      const result: { questions: Challenge[] } = await request(
        { op: "practice", from, recent, missed },
        revision,
        controller.signal,
      );
      setRecent(
        [...recent, ...result.questions.map((q) => q.question)].slice(-8),
      );
      setMissed([]);
      setQuestions(result.questions);
      setPick(undefined);
      dialog.current?.scrollTo(0, 0);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Try again.");
    } finally {
      if (current.current === controller) {
        setBusy(false);
        current.current = null;
      }
    }
  }
  const item = questions[0];
  const next = questions.length > 1;
  return (
    <>
      <div className={topic ? "quick-quiz" : "more"}>
        <button
          type="button"
          onClick={() => {
            onOpenChange?.(true);
            dialog.current?.showModal();
            if (!item) void more();
          }}
        >
          {item ? "Resume practice" : topic ? "Quiz this topic" : "Keep going"}
        </button>
        {!topic && (
          <small>Two new questions from OpenAI · Updates topic progress</small>
        )}
      </div>
      <dialog
        ref={dialog}
        aria-label="Extra practice"
        onClose={() => {
          onOpenChange?.(false);
          current.current?.abort();
          current.current = null;
          setBusy(false);
          if (!next && pick !== undefined && !score.saving && !score.failed)
            setQuestions([]);
        }}
      >
        <div className="stack">
          <div className="row">
            <b>{topic ? "Topic quiz" : "Extra practice"}</b>
            <button type="button" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </div>
          {busy ? (
            <p role="status">Writing two new questions…</p>
          ) : error ? (
            <>
              <p role="alert">{error}</p>
              <button type="button" onClick={more}>
                Try again
              </button>
            </>
          ) : (
            item && (
              <>
                <Practice
                  label={next ? "Question 1 of 2" : "Question 2 of 2"}
                  item={item}
                  pick={pick}
                  onPick={(i) => {
                    setPick(i);
                    void score.record({
                      from,
                      mode: "practice",
                      concept: item.concept,
                      grade: i === item.correct ? "correct" : "incorrect",
                    });
                    if (i !== item.correct)
                      setMissed([...missed, item.concept]);
                  }}
                />
                {!next && pick !== undefined && (
                  <div className="round-result" role="status">
                    <b>{2 - missed.length} of 2 correct</b>
                    {missed.length > 0 && (
                      <p>
                        Revisit {Array.from(new Set(missed)).join(" and ")}.
                      </p>
                    )}
                  </div>
                )}
                {score.failed ? (
                  <button type="button" onClick={score.retry}>
                    Retry saving score
                  </button>
                ) : (
                  pick !== undefined && (
                    <button
                      className="primary"
                      disabled={score.saving}
                      type="button"
                      onClick={() => {
                        if (next) {
                          setQuestions(questions.slice(1));
                          setPick(undefined);
                          dialog.current?.scrollTo(0, 0);
                        } else void more();
                      }}
                    >
                      {next ? "Next question" : "Keep going"}
                    </button>
                  )
                )}
              </>
            )
          )}
        </div>
      </dialog>
    </>
  );
}
