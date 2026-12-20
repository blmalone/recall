import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUp, LoaderCircle, Square } from "lucide-react";
import { RichText } from "./markdown";
import { ModelPicker } from "./model-picker";
import { useReply } from "./use-reply";
import type { ModelChoice } from "../lib/models";
import type { Exchange } from "../lib/model";
import { request, type Run } from "./client";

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
  run,
  initialModel,
  server,
  hasChat,
  opening,
  busy,
  start,
}: {
  id: string;
  chapter: number;
  revision: string;
  run: Run;
  initialModel: ModelChoice;
  server?: string;
  hasChat: boolean;
  opening?: string;
  busy: boolean;
  start?: (tailor: boolean) => void;
}) {
  const [model, setModel] = useState(initialModel);
  const { send: stream, preview, stop } = useReply(run);
  const [loading, load] = useState(hasChat);
  const [thread, setThread] = useState<Exchange[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");

  const latest = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const disabled = busy || !!pending || loading;
  useEffect(() => {
    if (!loading) return;
    const ctrl = new AbortController();
    request({ op: "chatHistory", id, chapter }, revision, ctrl.signal)
      .then((result) => {
        if (!ctrl.signal.aborted) {
          setThread(result.messages ?? []);
          load(false);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setError("Chat history could not be loaded. Reload to try again.");
          load(false);
        }
      });
    return () => ctrl.abort();
  }, [id, chapter, loading, revision]);
  useEffect(() => {
    const turn = latest.current;
    if (!turn || !pending) return;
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
    if (!question || disabled) return;
    setError("");
    setPending(question);
    input.current?.blur();
    try {
      const result = await stream({
        op: "askTutor",
        id,
        chapter,
        question,
        model,
      });
      if (result?.turn) {
        setThread([...thread, result.turn]);
        if (text === draft) setDraft("");
      }
    } finally {
      setPending("");
    }
  }
  return (
    <section className="tutor stack" aria-label="Lesson chat">
      <div className="row">
        <h2>Ask your tutor</h2>
        {(thread.length > 0 || opening) && (
          <button
            type="button"
            className="link"
            disabled={disabled}
            onClick={async () => {
              if (
                !confirm(
                  "Delete the saved conversation for this lesson? The lesson, quiz and scores will stay.",
                )
              )
                return;
              if (!(await run({ op: "clearChat", id, chapter }))) return;
              setThread([]);
              setError("");
            }}
          >
            Clear chat
          </button>
        )}
      </div>
      <div role="log" aria-label="Conversation" className="conversation">
        {loading && <small>Loading conversation…</small>}
        {thread.map(({ question, reply, model }, i) => (
          <div
            key={i}
            ref={!pending && i === thread.length - 1 ? latest : undefined}
          >
            <p className="utterance">{question}</p>
            <RichText text={reply} />
            <small>{model}</small>
          </div>
        ))}
        {pending && (
          <div ref={latest} key={thread.length} className="pending-turn">
            <p className="utterance">{pending}</p>
            {preview ? (
              <div className="streaming">
                <RichText text={preview} />
              </div>
            ) : (
              <p role="status">
                <LoaderCircle className="spin" /> Thinking…
              </p>
            )}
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
          maxLength={6000}
          rows={2}
          placeholder="Ask a follow-up…"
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
        <div className="model-actions">
          <ModelPicker
            value={model}
            server={server}
            disabled={disabled}
            onChange={setModel}
          />
          {pending ? (
            <button
              type="button"
              className="primary"
              aria-label="Stop generating"
              onClick={stop}
            >
              <Square />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Send question"
              className="primary"
              disabled={disabled || !draft.trim()}
            >
              <ArrowUp />
            </button>
          )}
        </div>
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
        Saved with this lesson. OpenAI uses recent messages and your topic
        progress. API charges apply.
      </small>
      {start && (
        <>
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => start(thread.length > 0)}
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
                onClick={() => start(false)}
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
