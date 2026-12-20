import { useState } from "react";
import { Clipboard, Copy, ArrowLeft, ArrowRight } from "lucide-react";
import { extract, parseDeck, prompt, type Input } from "../lib/imports";
import { studyOrder } from "../lib/model";
import { captureInput } from "../lib/capture";
import { QuestionRow } from "./library";
import type { Props } from "./client";

const tabs = ["Paste text", "Shared link", "ChatGPT export", "JSON cards"];
export function Import({ data, run }: Props) {
  const [tab, choose] = useState(data.ai ? 0 : 3),
    [text, setText] = useState(""),
    [title, setTitle] = useState("");
  const [original, retain] = useState(false),
    [list, setList] = useState<Input[]>([]),
    [selection, select] = useState<number[]>([]);
  const [msg, report] = useState(""),
    [search, find] = useState(""),
    [copied, copy] = useState(false),
    [processing, setProcessing] = useState(false);
  const drafts = studyOrder(data.cards, "draft");
  const manual = tab === 3,
    bulk = tab === 2,
    link = tab === 1;
  const inputKind = !manual && !bulk ? captureInput(text) : undefined;
  const invalidLink =
    inputKind &&
    (inputKind.kind === "private" ||
      inputKind.kind === "unsupported" ||
      (link && text.trim() && inputKind.kind !== "shared"));
  const disabled = !manual && !data.ai;
  async function generate() {
    report("");
    setProcessing(true);
    try {
      if (manual) {
        if (await run({ op: "cards", deck: parseDeck(text) })) {
          setText("");
          report("Imported. Review your drafts below.");
        }
      } else {
        let done = 0;
        for (const i of bulk ? selection : [-1]) {
          const input = bulk ? list[i] : { title, text };
          if (bulk)
            report(
              "Processing " + (done + 1) + " of " + selection.length + "…",
            );
          const result = await run({
            op: "generate",
            ...input,
            store: original,
            link: link || inputKind?.kind === "shared",
          });
          if (result) {
            done++;
            if (bulk) select((old) => old.filter((id) => id !== i));
            else {
              setTitle("");
              setText("");
            }
          }
        }
        report(
          done +
            " imported." +
            (bulk && done < selection.length
              ? " Unprocessed conversations remain selected."
              : done
                ? " Review your drafts below."
                : ""),
        );
      }
    } catch (e) {
      report((e as Error).message);
    } finally {
      setProcessing(false);
    }
  }
  return (
    <div className="narrow">
      <div className="title">
        <h1>Import</h1>
        <a className="link" href="#library">
          <ArrowLeft /> Library
        </a>
      </div>
      <div className="tabs">
        {tabs.map((name, i) => (
          <button
            type="button"
            disabled={processing}
            key={name}
            aria-pressed={tab === i}
            onClick={() => {
              choose(i);
              report("");
              setText("");
              setTitle("");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="stack">
        {manual ? (
          <>
            <p>
              Bring questions from ChatGPT without an API charge. Copy the
              prompt into your conversation, then paste the JSON it returns.
            </p>
            <button
              type="button"
              className="link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(prompt);
                  copy(true);
                } catch {
                  report("Select the prompt below and copy it.");
                }
              }}
            >
              <Copy />
              {copied ? "Prompt copied" : "Copy ChatGPT prompt"}
            </button>
            <details>
              <summary>View prompt and format</summary>
              <p className="original">{prompt}</p>
            </details>
          </>
        ) : (
          <p>
            {bulk
              ? "Choose conversations.json from your unzipped export. It stays on this device. Select individual conversations to send."
              : link
                ? "Only existing public ChatGPT links work. Keep private chats private by pasting their text."
                : "Copy the important parts of a conversation, article or note."}
          </p>
        )}
        {(manual || bulk) && (
          <input
            key={tab}
            aria-label="Choose JSON file"
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setList([]);
              select([]);
              setText("");
              report("Reading on this device…");
              try {
                const value = await file.text();
                if (manual) {
                  parseDeck(value);
                  setText(value);
                } else setList(extract(JSON.parse(value)));
                report("");
              } catch (e) {
                report(
                  e instanceof SyntaxError
                    ? "Choose a valid conversations.json file."
                    : (e as Error).message,
                );
              }
            }}
          />
        )}
        {bulk ? (
          list.length > 0 && (
            <>
              <input
                aria-label="Search conversations"
                type="search"
                placeholder="Find conversations"
                value={search}
                onChange={(e) => find(e.target.value)}
              />
              <div className="choices">
                {list.map(
                  (entry, i) =>
                    entry.title
                      .toLowerCase()
                      .includes(search.toLowerCase()) && (
                      <label key={entry.key} className="check">
                        <input
                          type="checkbox"
                          disabled={processing || entry.text.length > 90000}
                          checked={selection.includes(i)}
                          onChange={(e) =>
                            select(
                              e.target.checked
                                ? [...selection, i]
                                : selection.filter((n) => n !== i),
                            )
                          }
                        />
                        {entry.title}
                        {entry.text.length > 90000
                          ? " · Too long, paste a section instead"
                          : ""}
                      </label>
                    ),
                )}
              </div>
            </>
          )
        ) : (
          <>
            {!manual && !link && (
              <input
                aria-label="Title"
                placeholder="Title (optional)"
                value={title}
                maxLength={140}
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
            <textarea
              aria-label={tabs[tab]}
              rows={link ? 2 : 7}
              maxLength={manual ? 1500000 : 90000}
              placeholder={
                manual
                  ? "Paste JSON cards here…"
                  : link
                    ? "https://chatgpt.com/share/…"
                    : "Paste a conversation or notes…"
              }
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              type="button"
              className="link"
              onClick={async () => {
                try {
                  setText(await navigator.clipboard.readText());
                } catch {
                  report("Touch and hold the text field, then tap Paste.");
                }
              }}
            >
              <Clipboard />
              Paste from clipboard
            </button>
          </>
        )}
        {invalidLink && (
          <p role="status">
            {inputKind?.kind === "private" ? (
              <>
                Open this private chat in desktop Chrome and click Remember
                this, or paste the text instead.{" "}
                <a
                  className="link"
                  href={inputKind.text}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open in ChatGPT <ArrowRight />
                </a>
              </>
            ) : (
              "Use a ChatGPT share link or paste the conversation in Paste text."
            )}
          </p>
        )}
        {!manual && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={original}
                onChange={(e) => retain(e.target.checked)}
              />
              Keep a copy of the original text
            </label>
            <small>
              {disabled
                ? "API generation is off. Use JSON cards for free."
                : "OpenAI receives your selection and relevant prior questions and tags. Only drafts, short excerpts, a title and a duplicate check are saved by default."}
            </small>
          </>
        )}
        <button
          type="button"
          className="primary"
          onClick={generate}
          disabled={
            disabled ||
            processing ||
            !!invalidLink ||
            (bulk ? !selection.length : !text.trim())
          }
        >
          {manual ? "Import cards" : "Generate questions"}
          {bulk ? " (" + selection.length + ")" : ""}
          <ArrowRight />
        </button>
        <span role="status">{msg}</span>
      </div>
      {!!drafts.length && (
        <section>
          <div className="row">
            <h2>Review drafts</h2>
            <small>{drafts.length} pending</small>
          </div>
          {drafts.map((c) => (
            <QuestionRow key={c.id} data={data} run={run} card={c} />
          ))}
        </section>
      )}
    </div>
  );
}
