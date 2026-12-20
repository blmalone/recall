import { memo, useState, useDeferredValue, useMemo } from "react";
import {
  Plus,
  ChevronDown,
  Search,
  RotateCw,
  Pencil,
  Trash2,
  Check,
} from "lucide-react";
import { studyOrder, kinds, type Item, type Question } from "../lib/model";
import { request, type Props, fmt } from "./client";
import { Topics, TopicDetail } from "./topics";
import { Answer } from "./review";
export const QuestionRow = memo(function QuestionRow({
  data,
  run,
  card: c,
}: { card: Item } & Props) {
  const [editing, edit] = useState(false),
    [body, setBody] = useState(""),
    [error, setError] = useState("");
  const source = data.sources.find((s) => s.id === c.source);
  if (!source) throw Error("Missing source metadata");
  const draft = c.status === "draft";
  async function submit(form: FormData) {
    const str = (k: string) => String(form.get(k)).trim();
    const split = (k: string, sep: string) =>
      str(k)
        .split(sep)
        .map((t) => t.trim())
        .filter(Boolean);
    const card: Question = {
      question: str("question"),
      answer: str("answer"),
      type: str("type") as Question["type"],
      excerpt: str("excerpt"),
      warning: str("warning"),
      tags: split("tags", ","),
      keyPoints: split("keyPoints", "\n"),
    };
    if (await run({ op: "edit", id: c.id, card })) edit(false);
  }
  const remove = () => {
    if (draft || confirm("Delete this question and its review history?"))
      run({ op: "remove", id: c.id });
  };
  return (
    <details className="item" open={draft}>
      <summary>
        <span className="meta">
          {c.type} · {c.tags.join(" / ") || "Untagged"}{" "}
          {c.status === "suspended" ? " · Suspended" : draft ? " · Draft" : ""}{" "}
          {c.warning ? " · Check claim" : ""}
        </span>
        <b>{c.question}</b>
        <ChevronDown />
      </summary>
      {editing ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            submit(new FormData(e.currentTarget));
          }}
        >
          <label>
            Question
            <textarea
              name="question"
              defaultValue={c.question}
              maxLength={800}
              required
            />
          </label>
          <label>
            Model answer
            <textarea
              name="answer"
              rows={4}
              required
              maxLength={2400}
              defaultValue={c.answer}
            />
          </label>
          <label>
            Key points, one per line
            <textarea
              name="keyPoints"
              required
              rows={3}
              defaultValue={c.keyPoints.join("\n")}
            />
          </label>
          <label>
            Type
            <select name="type" defaultValue={c.type}>
              {kinds.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            Topics, separated by commas
            <input name="tags" defaultValue={c.tags.join(", ")} />
          </label>
          <label>
            Source excerpt
            <textarea name="excerpt" maxLength={600} defaultValue={c.excerpt} />
          </label>
          <label>
            Claim to verify
            <input name="warning" maxLength={500} defaultValue={c.warning} />
          </label>
          <div className="actions">
            <button type="submit" className="primary">
              Save changes
            </button>
            <button type="button" onClick={() => edit(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <Answer card={c} />
          <div className="context">
            <b>{source.title}</b>
            {c.excerpt && <blockquote>{c.excerpt}</blockquote>}
            {source.stored && (
              <button
                type="button"
                className="link"
                onClick={async () => {
                  if (body) return setBody("");
                  try {
                    setBody(
                      (
                        await request(
                          { op: "source", id: c.source },
                          data.revision,
                        )
                      ).body,
                    );
                  } catch {
                    setError("Unable to load original.");
                  }
                }}
              >
                {body ? "Hide" : "View"} original
              </button>
            )}
            {source.stored && body && <p className="original">{body}</p>}
            {error}
            {(source.stored || c.excerpt) && (
              <button
                type="button"
                className="link danger"
                onClick={() => {
                  if (
                    confirm(
                      "Remove the original text, title and all excerpts from this source? Questions and schedules will remain.",
                    )
                  )
                    run({ op: "forget", id: c.source });
                }}
              >
                Delete source text
              </button>
            )}
          </div>
          {!draft && (
            <small>
              {c.memory.reps
                ? "Next review " +
                  fmt(c.memory.dueAt.toString(), data.settings.zone) +
                  " · " +
                  c.memory.reps +
                  " reviews"
                : "New question"}
            </small>
          )}
          <div className="actions">
            {draft && (
              <button
                type="button"
                className="primary"
                onClick={() => run({ op: "approve", id: c.id })}
              >
                <Check />
                Approve
              </button>
            )}
            <button type="button" onClick={() => edit(true)}>
              <Pencil />
              Edit
            </button>
            {draft ? (
              data.ai && (
                <button
                  type="button"
                  disabled={!source.stored && !c.excerpt}
                  onClick={() => run({ op: "regenerate", id: c.id })}
                >
                  <RotateCw />
                  Regenerate
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => run({ op: "toggle", id: c.id })}
              >
                {c.status === "active" ? "Suspend" : "Resume"}
              </button>
            )}
            <button type="button" className="danger" onClick={remove}>
              <Trash2 />
              {draft ? "Discard" : "Delete"}
            </button>
          </div>
        </>
      )}
    </details>
  );
});
export function Library({
  data,
  run,
  filter,
  sub,
}: { filter?: string; sub?: string } & Props) {
  const drafts = data.cards.filter((c) => c.status === "draft").length;
  const tab = filter === "drafts" || filter === "topics" ? filter : "";
  const topic =
    tab === "topics" ? data.topics.find((t) => t.id === sub) : undefined;
  const [query, search] = useState(""),
    [type, setType] = useState(""),
    [source, setSource] = useState(
      tab === "drafts" ? sub || "" : tab ? "" : filter || "",
    ),
    [tag, setTag] = useState("");
  const needle = useDeferredValue(query.trim().toLowerCase());
  const index = useMemo(() => {
    const aliases = new Map(data.topics.map((t) => [t.id, t.aliases]));
    const cards =
      tab === "drafts"
        ? studyOrder(data.cards, "draft")
        : data.cards.slice().reverse();
    return cards.map(
      (c) =>
        [
          c,
          [
            c.question,
            c.answer,
            c.excerpt,
            ...c.tags,
            ...(c.topicIds ?? []).flatMap((id) => aliases.get(id) ?? []),
            ...c.keyPoints,
          ]
            .join(" ")
            .toLowerCase(),
        ] as const,
    );
  }, [data.cards, data.topics, tab]);
  const tags = useMemo(
    () => [...new Set(data.cards.flatMap((c) => c.tags))].sort(),
    [data.cards],
  );
  const items = useMemo(
    () =>
      index
        .filter(
          ([c, text]) =>
            (tab === "drafts"
              ? c.status === "draft"
              : topic || source || c.status !== "draft") &&
            (!topic || c.topicIds?.includes(topic.id)) &&
            (!type || type === c.type) &&
            (!tag || c.tags.includes(tag)) &&
            (!source || source === c.source) &&
            text.includes(needle),
        )
        .map(([c]) => c),
    [index, tab, topic, source, type, tag, needle],
  );
  return (
    <>
      <div className="title">
        <h1>Library</h1>
        <a href="#import" className="link">
          <Plus /> Import
        </a>
      </div>
      <div className="library-tabs">
        {[
          ["", "Questions"],
          ["topics", "Topics"],
          ...(drafts || tab === "drafts"
            ? [["drafts", "Drafts" + (drafts ? " · " + drafts : "")]]
            : []),
        ].map(([key, label]) => (
          <a
            key={key}
            aria-current={key === tab ? "page" : undefined}
            href={"#library" + (key ? "/" + key : "")}
          >
            {label}
          </a>
        ))}
      </div>
      {tab === "topics" && !topic ? (
        <Topics data={data} />
      ) : (
        <>
          {topic ? (
            <TopicDetail topic={topic} run={run} data={data} />
          ) : (
            <>
              <label className="search">
                <Search />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder="Search your library"
                  aria-label="Search library"
                />
              </label>
              <div className="filters">
                <select
                  aria-label="Topic"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                >
                  <option value="">All topics</option>
                  {tags.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <select
                  aria-label="Source"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                >
                  <option value="">All sources</option>
                  {data.sources.map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Question type"
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                >
                  <option value="">All types</option>
                  {kinds.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </div>
            </>
          )}
          {items.length ? (
            items.map((c) => (
              <QuestionRow key={c.id} data={data} run={run} card={c} />
            ))
          ) : tab === "drafts" &&
            (!drafts ||
              (source &&
                !query &&
                !tag &&
                !type &&
                !data.cards.some(
                  (c) => c.status === "draft" && c.source === source,
                ))) ? (
            <p>
              {drafts ? (
                <>
                  Drafts from this source reviewed.{" "}
                  <a className="link" href="#library/drafts">
                    Review remaining drafts
                  </a>
                </>
              ) : (
                <>
                  All drafts reviewed.{" "}
                  <a className="link" href="#today">
                    Back to Today
                  </a>
                </>
              )}
            </p>
          ) : (
            <p>
              {drafts && !query && !type && !source && !tag && !topic ? (
                <>
                  You have drafts awaiting approval.{" "}
                  <a className="link" href="#library/drafts">
                    Review drafts
                  </a>
                </>
              ) : (
                <>
                  No matching questions.{" "}
                  <a className="link" href="#import">
                    Import questions
                  </a>
                </>
              )}
            </p>
          )}
        </>
      )}
    </>
  );
}
