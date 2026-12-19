import { useEffect, useRef, useState } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { QuestionRow } from "./library";
import type { Props } from "./client";

type Chat = { title: string; text: string };
type Stage =
  "connecting" | "generating" | "unavailable" | "failed" | "complete";

export function ChatImport({ data, run, id }: { id?: string } & Props) {
  const [stage, setStage] = useState<Stage>("connecting");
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
      void submit(payload);
    }
    window.addEventListener("message", receive);
    window.postMessage({ type: "recall:ready", id }, location.origin);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
    };
  }, [id, data.ai]);
  const cards = data.cards.filter((c) => c.source === source);
  const drafts = cards.filter((c) => c.status === "draft");
  const busy = stage === "connecting" || stage === "generating";
  return (
    <section className="narrow">
      <span className="meta">From ChatGPT</span>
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
                ? "Connecting to the open conversation…"
                : "Creating questions from the loaded messages. Recall will keep only short excerpts."}
            </p>
            <LoaderCircle className="spin" />
          </div>
        )}
        {stage === "unavailable" && (
          <p>
            {data.ai
              ? "The transfer expired or the extension couldn’t connect. Check site access for both sites, then tap Import to Recall again in ChatGPT."
              : "Generation is disabled on this Recall server. Add an OpenAI key or use JSON cards."}
          </p>
        )}
        {stage === "failed" && (
          <>
            <p>
              Check the message above. If this conversation was already
              imported, its questions are in your library.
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
                : cards.length + " approved from this conversation."}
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
