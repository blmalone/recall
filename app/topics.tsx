import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, Search } from "lucide-react";
import type { Plan, Topic } from "../lib/model";
import { TopicEvidence } from "./understanding";
import { topicKey } from "../lib/topics";
import { go, type Props } from "./client";

export function Plans({ plans }: { plans: Plan[] }) {
  return plans.map((p) => (
    <a key={p.id} className="topic-row" href={"#learn/" + p.id}>
      <div>
        <b>{p.topic}</b>
        <small>
          {p.completed.length} of {p.chapters.length} lessons complete
        </small>
      </div>
      {p.completed.length === p.chapters.length ? (
        <Check aria-label="Complete" />
      ) : (
        <ArrowRight />
      )}
    </a>
  ));
}

export function Topics({ data }: { data: Props["data"] }) {
  const [query, setQuery] = useState("");
  const topics = data.topics
    .filter((t) =>
      [t.name, ...t.aliases].some(
        (s) =>
          s.toLowerCase().includes(query.trim().toLowerCase()) ||
          topicKey(s) === topicKey(query),
      ),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <label className="search">
        <Search />
        <input
          type="search"
          aria-label="Search topics"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search names and aliases"
        />
      </label>
      {topics.map((t) => {
        const questions = data.cards.filter((c) =>
          c.topicIds?.includes(t.id),
        ).length;
        const plans = data.plans.filter((p) => p.topicId === t.id).length;
        return (
          <a className="topic-row" key={t.id} href={"#library/topics/" + t.id}>
            <div>
              <b>{t.name}</b>
              <small>
                {[
                  plans && plans + " plan" + (plans === 1 ? "" : "s"),
                  questions &&
                    questions + " question" + (questions === 1 ? "" : "s"),
                  ...t.aliases.slice(0, 2),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
            <ArrowRight />
          </a>
        );
      })}
      {!topics.length && (
        <p>
          {query
            ? "No matching topics."
            : "Your plans and imported questions will appear here by topic."}
        </p>
      )}
    </>
  );
}

export function TopicDetail({ data, run, topic: t }: Props & { topic: Topic }) {
  const id = t.id;
  const plans = data.plans.filter((p) => p.topicId === id);
  const sources = data.sources.filter(
    (s) => s.topicIds?.includes(id) && s.method !== "lesson",
  );
  const links = data.connections.filter((c) => c.from === id || c.to === id);
  const others = data.topics
    .filter((o) => o !== t)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((o) => (
      <option key={o.id} value={o.id}>
        {o.name}
      </option>
    ));
  return (
    <section className="topic-detail">
      <a className="link" href="#library/topics">
        <ArrowLeft /> All topics
      </a>
      <div className="row">
        <h2>{t.name}</h2>
        {data.ai && (
          <a className="link" href={plans.length ? "#learn" : "#learn/" + t.id}>
            Learn a topic <ArrowRight />
          </a>
        )}
      </div>
      {t.aliases.length > 0 && (
        <small>Also known as {t.aliases.join(", ")}</small>
      )}
      <TopicEvidence data={data} run={run} topic={t} />
      <details key={JSON.stringify(t)}>
        <summary>Manage topic</summary>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const details = e.currentTarget.closest("details");
            const form = new FormData(e.currentTarget);
            const name = String(form.get("name")).trim();
            const aliases = String(form.get("aliases"))
              .split(",")
              .map((v) => v.trim())
              .filter(Boolean);
            if (await run({ op: "editTopic", id, name, aliases }))
              details?.removeAttribute("open");
          }}
        >
          <label>
            Topic name
            <input name="name" required maxLength={48} defaultValue={t.name} />
          </label>
          <label>
            Aliases, separated by commas
            <input name="aliases" defaultValue={t.aliases.join(", ")} />
          </label>
          <button type="submit">Save topic</button>
        </form>
        {others.length > 0 && (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const into = String(new FormData(e.currentTarget).get("into"));
              if (
                confirm(
                  "Merge into " +
                    data.topics.find((o) => o.id === into)?.name +
                    "? All questions and plans will move together. This cannot be undone.",
                ) &&
                (await run({ op: "mergeTopic", id, into }))
              )
                go("library/topics/" + into);
            }}
          >
            <label>
              Merge into
              <select name="into" required defaultValue="">
                <option value="">Choose another topic</option>
                {others}
              </select>
            </label>
            <button type="submit">Merge topics</button>
          </form>
        )}
        <button
          className="link danger"
          type="button"
          onClick={async () => {
            if (
              confirm(
                "Remove this topic, its aliases, quiz associations and its connections? Plans, sources, questions and review history will stay.",
              ) &&
              (await run({ op: "deleteTopic", id }))
            )
              go("library/topics");
          }}
        >
          Delete topic
        </button>
      </details>
      {plans.length > 0 && (
        <>
          <h3>Learning plans</h3>
          <Plans plans={plans} />
        </>
      )}
      {sources.length > 0 && (
        <>
          <h3>Sources</h3>
          {sources.map((s) => (
            <a className="topic-row" key={s.id} href={"#library/" + s.id}>
              <b>{s.title}</b>
              <ArrowRight />
            </a>
          ))}
        </>
      )}
      {others.length > 0 && (
        <>
          <h3>Connections</h3>
          {links.map((c) => {
            const other = c.from === id ? c.to : c.from;
            return (
              <div className="topic-row" key={c.card ?? other}>
                <a href={"#library/topics/" + other}>
                  <b>{data.topics.find((o) => o.id === other)?.name}</b>
                  <small>{c.note}</small>
                </a>
                {!c.card && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => run({ op: "disconnect", id, to: other })}
                  >
                    Unlink
                  </button>
                )}
              </div>
            );
          })}
          <details>
            <summary>Connect another topic</summary>
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                const el = e.currentTarget;
                const form = new FormData(el);
                if (
                  await run({
                    op: "connect",
                    id,
                    to: String(form.get("to")),
                    note: String(form.get("note")),
                  })
                ) {
                  el.reset();
                  el.closest("details")?.removeAttribute("open");
                }
              }}
            >
              <label>
                Related topic
                <select name="to" required defaultValue="">
                  <option value="">Choose a topic</option>
                  {others}
                </select>
              </label>
              <label>
                How do they connect?
                <input name="note" required maxLength={180} />
              </label>
              <button type="submit">Save connection</button>
            </form>
          </details>
        </>
      )}
      <h3>Questions</h3>
    </section>
  );
}
