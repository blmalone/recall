import { useState } from "react";
import { ArrowRight, ExternalLink, Link2 } from "lucide-react";
import { captureInput } from "../lib/capture";
import { go, type Run } from "./client";

export function Capture({ run }: { run: Run }) {
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const input = captureInput(value);
  const privateChat = input.kind === "private";
  const unsupported = input.kind === "unsupported";
  return (
    <form
      className="capture"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!input.text || pending || privateChat || unsupported) return;
        const start = location.hash;
        setFailed(false);
        setPending(true);
        try {
          const result = await run({
            op: "generate",
            title: "",
            text: input.text,
            store: false,
            link: input.kind === "shared",
          });
          if (!result) setFailed(true);
          if (result && location.hash === start)
            go("library/drafts/" + result.sources[0].id);
        } finally {
          setPending(false);
        }
      }}
    >
      <div className="capture-line">
        <label>
          <Link2 />
          <textarea
            aria-label="ChatGPT link or text"
            aria-describedby="capture-help"
            rows={1}
            maxLength={90000}
            placeholder="Paste a ChatGPT link or text"
            readOnly={pending}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setFailed(false);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                !e.shiftKey &&
                (input.kind === "shared" || e.metaKey || e.ctrlKey)
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        {privateChat ? (
          <a
            className="primary"
            href={input.text}
            rel="noreferrer"
            target="_blank"
          >
            Open in ChatGPT <ExternalLink />
          </a>
        ) : (
          <button
            className="primary"
            type="submit"
            disabled={!input.text || pending || unsupported}
          >
            {pending ? "Creating drafts…" : "Remember this"} <ArrowRight />
          </button>
        )}
      </div>
      <div className="capture-help">
        <small id="capture-help" aria-live="polite">
          {failed && input.kind === "shared" ? (
            <>
              If the link can’t be read, paste the text or{" "}
              <a
                className="link"
                target="_blank"
                href={input.text}
                rel="noreferrer"
              >
                open the chat
              </a>{" "}
              and use Remember this in Chrome.
            </>
          ) : privateChat ? (
            "Private chat. Open it in desktop Chrome and click Remember this, or paste the text here."
          ) : unsupported ? (
            "Use a ChatGPT share link or paste the text itself."
          ) : input.text ? (
            "OpenAI creates drafts for approval. Recall keeps the title and excerpts."
          ) : (
            "Use a shared link or paste text from a private chat."
          )}
        </small>
        <a className="link" href="#import">
          More options <ArrowRight />
        </a>
      </div>
    </form>
  );
}
