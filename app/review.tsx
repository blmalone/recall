import { More } from "./more";
import { useLayoutEffect, useState } from "react";
import { Undo2, X, ArrowRight, Check } from "lucide-react";
import { queue, interval, type Item } from "../lib/model";
import { go, type Props } from "./client";
export function Answer({ card }: { card: Item }) {
  return (
    <div className="answer">
      {card.warning && (
        <p className="warning">Check this claim — {card.warning}</p>
      )}
      <p>{card.answer}</p>
      <h3>Key points</h3>
      <ul>
        {card.keyPoints.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}
export function Review({ data, run, busy }: Props & { busy: boolean }) {
  const [ids] = useState(() =>
    queue(data, data.history, new Date(data.now)).all.map((c) => c.id),
  );
  const [index, setIndex] = useState(0),
    [shown, reveal] = useState(false);
  const item = data.cards.find((c) => c.id === ids[index]);
  const events = data.history.slice(data.history.length - index);
  async function undo() {
    if (index && (await run({ op: "undo", id: events[index - 1].id }))) {
      setIndex(index - 1);
      reveal(false);
      window.scrollTo(0, 0);
    }
  }
  async function grade(n: 1 | 2 | 3 | 4) {
    if (item && shown && (await run({ op: "grade", id: item.id, grade: n }))) {
      setIndex(index + 1);
      reveal(false);
      window.scrollTo(0, 0);
    }
  }
  useLayoutEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || busy) return;
      if (e.key === "Escape") go("today");
      if (e.key.toLowerCase() === "z") undo();
      if (item && e.code === "Space") {
        e.preventDefault();
        reveal(true);
      }
      if (/^[1234]$/.test(e.key)) grade(Number(e.key) as 1 | 2 | 3 | 4);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <>
      <div className="row reviewbar">
        <button type="button" disabled={!index || busy} onClick={undo}>
          <Undo2 />
          Undo
        </button>
        <span>
          {Math.min(ids.length, index + 1)} of {ids.length}
        </span>
        <button
          type="button"
          aria-label="End review"
          onClick={() => go("today")}
        >
          <X />
        </button>
      </div>
      <div className="track">
        <i style={{ width: (100 * index) / (ids.length || 1) + "%" }} />
      </div>
      {item ? (
        <>
          <article key={item.id}>
            <div className="meta">
              {item.type} · {item.tags.join(" / ")}
            </div>
            <h1>{item.question}</h1>
            {shown ? (
              <Answer card={item} />
            ) : (
              <p className="hint">Try answering aloud or in your head.</p>
            )}
          </article>
          <footer>
            {shown ? (
              <>
                <p>How well did you remember?</p>
                <div className="grades">
                  {(["Again", "Hard", "Good", "Easy"] as const).map(
                    (label, i) => (
                      <button
                        type="button"
                        key={label}
                        disabled={busy}
                        onClick={() => grade((i + 1) as 1 | 2 | 3 | 4)}
                      >
                        <b>{label}</b>
                        <small>
                          {interval(data.intervals[item.id]?.[i] ?? 0)}
                        </small>
                      </button>
                    ),
                  )}
                </div>
                <small className="keys">1 – 4 to rate · Z to undo</small>
              </>
            ) : (
              <button
                type="button"
                className="primary"
                onClick={() => reveal(true)}
              >
                Show answer <kbd>Space</kbd>
              </button>
            )}
          </footer>
        </>
      ) : (
        <div className="summary">
          <Check />
          <h1>Session complete</h1>
          <p>
            {index} reviewed · {events.filter((e) => e.grade > 1).length}{" "}
            recalled · {events.filter((e) => e.fresh).length} new
          </p>
          {data.ai && index > 0 && (
            <More
              run={run}
              revision={data.revision}
              from={{ card: ids[ids.length - 1] }}
            />
          )}
          <button type="button" className="primary" onClick={() => go("today")}>
            Back to Today <ArrowRight />
          </button>
        </div>
      )}
    </>
  );
}
