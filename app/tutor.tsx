import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUp, LoaderCircle } from "lucide-react";
import type { Exchange } from "../lib/model";
import { request } from "./client";

const prompts = [
  "Explain more simply",
  "Give me an analogy",
  "Show me an example",
  "Go deeper",
];

export function Tutor({
  id,
  chapter,
  revision,
  busy,
  start,
}: {
  id: string;
  chapter: number;
  revision: string;
  busy: boolean;
  start?: (discussion: Exchange[]) => void;
}) {
  const [thread, setThread] = useState<Exchange[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const controller = useRef<AbortController | null>(null);
  const latest = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const disabled = busy || !!pending;
  const discussion = thread.slice(-4);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const turn = latest.current;
    if (!turn || (!pending && !thread.length)) return;
    // Keep the start of a long reply visible above the mobile navigation.
    const rect = turn.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 110) {
      turn.scrollIntoView({
        block: rect.height > window.innerHeight - 210 ? "start" : "end",
      });
    }
  }, [pending, thread]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || controller.current || busy) return;
    const active = new AbortController();
    controller.current = active;
    setError("");
    setPending(question);
    input.current?.blur();
    try {
      const { reply } = await request(
        { op: "askTutor", id, chapter, question, discussion },
        revision,
        active.signal,
      );
      setThread([...thread, { question, reply }]);
      if (text === draft) setDraft("");
    } catch (e) {
      if (!active.signal.aborted)
        setError(e instanceof Error ? e.message : "Try again.");
    } finally {
      controller.current = null;
      setPending("");
    }
  }
  return (
    <section className="tutor stack" aria-label="Lesson chat">
      <div className="row">
        <h2>Ask your tutor</h2>
        {thread.length > 0 && (
          <button
            type="button"
            className="link"
            disabled={disabled}
            onClick={() => {
              setThread([]);
              setError("");
            }}
          >
            Clear chat
          </button>
        )}
      </div>
      <div role="log" aria-label="Conversation" className="conversation">
        {thread.map(({ question, reply }, i) => (
          <div
            key={i}
            ref={!pending && i === thread.length - 1 ? latest : undefined}
          >
            <p className="utterance">{question}</p>
            <p>{reply}</p>
          </div>
        ))}
        {pending && (
          <div ref={latest}>
            <p className="utterance">{pending}</p>
            <p role="status">
              <LoaderCircle className="spin" /> Thinking…
            </p>
          </div>
        )}
      </div>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <textarea
          aria-label="Ask your tutor"
          ref={input}
          value={draft}
          maxLength={1200}
          rows={2}
          placeholder="Ask anything about this lesson…"
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              window.matchMedia("(pointer:fine)").matches
            ) {
              e.preventDefault();
              void send(draft);
            }
          }}
        />
        <button
          type="submit"
          aria-label="Send question"
          className="primary"
          disabled={disabled || !draft.trim()}
        >
          <ArrowUp />
        </button>
      </form>
      <div className="suggestions">
        {prompts.map((text) => (
          <button
            type="button"
            key={text}
            disabled={disabled}
            onClick={() => void send(text)}
          >
            {text}
          </button>
        ))}
      </div>
      <small>
        Chat clears when you leave. OpenAI uses the lesson and your last four
        exchanges. Each reply uses API credit.
      </small>
      {start && (
        <>
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => start(discussion)}
          >
            Quiz me <ArrowRight />
          </button>
          {thread.length > 0 && (
            <div className="quiz-note">
              <small>
                Quiz me uses one AI request to tailor two questions to this
                chat.
              </small>
              <button
                type="button"
                className="link"
                disabled={disabled}
                onClick={() => start([])}
              >
                Use existing questions instead
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
