import { useEffect, useRef, useState } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { studyOrder } from "../lib/model";
import { QuestionRow } from "./library";
import type { Props } from "./client";

type Chat = { title: string; text: string };
type Stage =
  | "preview"
  | "connecting"
  | "generating"
  | "unavailable"
  | "failed"
  | "complete";

export function ChatImport({ data, run, id }: { id?: string } & Props) {
  const [stage, setStage] = useState<Stage>("connecting");
  const [page, setPage] = useState<Chat>();
  const [kind, setKind] = useState("Chrome");
  const [issue, setIssue] = useState("");
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const retry = useRef<Chat | null>(null);
  const latestRun = useRef(run);
  useEffect(() => {
    latestRun.current = run;
  }, [run]);
  async function submit(chat: Chat) {
    setName(chat.title);
    setStage("generating");
    const result = await latestRun.current({
      op: "generate",
      title: chat.title,
      text: chat.text,
      link: false,
      store: false,
    });
    if (!result) {
      retry.current = chat;
      setStage("failed");
      return;
    }
    retry.current = null;
    const imported = result.sources[0];
    setName(imported.title);
    setSource(imported.id);
    setStage("complete");
  }
  useEffect(() => {
    if (!id || !data.ai) {
      setStage("unavailable");
      return;
    }
    const timeout = window.setTimeout(() => {
      window.removeEventListener("message", receive);
      setStage("unavailable");
    }, 8000);
    function receive(event: MessageEvent) {
      if (
        event.source !== window ||
        event.origin !== location.origin ||
        event.data?.type !== "recall:import" ||
        event.data.id !== id
      )
        return;
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
      // Remove the spent, opaque handoff ID from the browser history.
      history.replaceState(history.state, "", "#import/extension");
      const payload = event.data.payload;
      if (payload?.error) {
        setIssue(pageError(payload.error));
        setStage("unavailable");
        return;
      }
      if (
        !payload ||
        typeof payload.title !== "string" ||
        typeof payload.text !== "string" ||
        !payload.text.trim() ||
        payload.text.length > 90000
      ) {
        setStage("unavailable");
        return;
      }
      if (payload.kind === "page" || payload.kind === "selection") {
        setKind(payload.kind === "selection" ? "Selected text" : "Webpage");
        setPage({ title: payload.title, text: payload.text });
        setStage("preview");
        return;
      }
      if (payload.kind && payload.kind !== "chat") {
        setStage("unavailable");
        return;
      }
      setKind("ChatGPT");
      void submit(payload);
    }
    window.addEventListener("message", receive);
    window.postMessage({ type: "recall:ready", id }, location.origin);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
    };
  }, [id, data.ai]);
  if (stage === "preview" && page)
    return (
      <section className="narrow">
        <span className="meta">{kind} · Preview</span>
        <h1>Import from the web</h1>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!page.text.trim()) return;
            setPage(undefined);
            void submit(page);
          }}
        >
          <label>
            Source title
            <input
              value={page.title}
              maxLength={140}
              onChange={(e) => setPage({ ...page, title: e.target.value })}
            />
          </label>
          <label>
            Text to study
            <textarea
              value={page.text}
              rows={10}
              maxLength={90000}
              onChange={(e) => setPage({ ...page, text: e.target.value })}
            />
          </label>
          <p>
            Remove anything private. Only when you generate questions will this
            text be sent to Recall and OpenAI. Recall keeps the title and short
            excerpts.
          </p>
          <div className="actions">
            <button
              type="submit"
              className="primary"
              disabled={!page.text.trim()}
            >
              Generate questions <ArrowRight />
            </button>
            <a className="link" href="#import">
              Cancel
            </a>
          </div>
        </form>
      </section>
    );
  const cards = data.cards.filter((c) => c.source === source);
  const drafts = studyOrder(cards, "draft");
  const busy = stage === "connecting" || stage === "generating";
  return (
    <section className="narrow">
      <span className="meta">From {kind}</span>
      <h1>
        {stage === "complete"
          ? drafts.length
            ? "Review drafts"
            : "Review complete"
          : busy
            ? "Preparing questions"
            : "Import paused"}
      </h1>
      <div className="stack">
        {name && <h2>{name}</h2>}
        {busy && (
          <div className="row" role="status">
            <p>
              {stage === "connecting"
                ? "Connecting to Chrome…"
                : "Creating questions from your text. Recall will keep only short excerpts."}
            </p>
            <LoaderCircle className="spin" />
          </div>
        )}
        {stage === "unavailable" && (
          <p>
            {issue ||
              (data.ai
                ? "The transfer expired or the extension couldn’t connect. Check site access and try the Recall button again."
                : "Generation is disabled on this Recall server. Add an OpenAI key or use JSON cards.")}
          </p>
        )}
        {stage === "failed" && (
          <>
            <p>
              Check the message above. If this source was already imported, its
              questions are in your library.
            </p>
            <div className="actions">
              <a className="primary" href="#library">
                Open library <ArrowRight />
              </a>
              <button
                type="button"
                onClick={() => {
                  if (retry.current) void submit(retry.current);
                }}
              >
                Try again
              </button>
            </div>
          </>
        )}
        {stage === "complete" && (
          <>
            <p>
              {drafts.length
                ? drafts.length +
                  " pending · Check each answer before approving."
                : cards.length + " approved from this source."}
            </p>
            {drafts.map((card) => (
              <QuestionRow key={card.id} card={card} data={data} run={run} />
            ))}
            {!drafts.length && (
              <a className="primary" href="#today">
                Back to Today <ArrowRight />
              </a>
            )}
          </>
        )}
        {!busy && (
          <a className="link" href="#import">
            All imports <ArrowRight />
          </a>
        )}
      </div>
    </section>
  );
}

function pageError(reason: string) {
  switch (reason) {
    case "reload":
      return "Refresh your ChatGPT tab and click the Recall icon again.";
    case "selection":
      return "Select a passage outside a form or editor, then click the Recall icon again.";
    case "long":
      return "This page exceeds 90,000 characters. Highlight a shorter passage and click the Recall icon again.";
    case "empty":
      return "No readable text found. Highlight a passage and try again, or paste the text in Import.";
    default:
      return "Chrome can't read this page. Try a regular webpage or paste text in Import.";
  }
}
