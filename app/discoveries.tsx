import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { prettyDate } from "../lib/calendar";
import {
  difference,
  questions,
  type Discovery,
  type DiscoveryId,
  type Pair,
} from "../lib/discoveries";
import { clockLabel } from "../lib/metrics";
import { convertKg, type Weight } from "../lib/types";
import {
  evidenceSummary,
  resultLabel,
  pairCount,
  takeaway,
  topics,
  withUnit,
} from "./discovery-copy";
import { Modal, Picker } from "./shared";

function accent(id: DiscoveryId) {
  return { "--accent": topics[id].color } as CSSProperties;
}

function Label({ id }: { id: DiscoveryId }) {
  const Icon = topics[id].icon;
  return (
    <span className="discoveryLabel" style={accent(id)}>
      <Icon />
      {questions[id].label}
    </span>
  );
}

function duration(minutes: number) {
  const value = Math.round(minutes);
  return `${Math.floor(value / 60)}h ${String(value % 60).padStart(2, "0")}m`;
}
function Records({
  pair,
  id,
  weight,
}: {
  pair: Pair;
  id: DiscoveryId;
  weight: Weight;
}) {
  const { changed, usual, lift } = pair;
  const columns = {
    readiness: ["Workout", "Readiness", "Reps"],
    timing: ["Wake date", "Bedtime", "Asleep", "HRV"],
    carryover: ["Wake date", "Prior 3 avg", "Asleep", "Pulse"],
  }[id];
  return (
    <div aria-live="polite" aria-atomic="true">
      {lift && (
        <h4>
          {lift.name} · {+convertKg(lift.kg, weight).toFixed(1)} {weight}
        </h4>
      )}
      <table className="pairRecords">
        <thead>
          <tr>
            {columns.map((title) => (
              <th scope="col" key={title}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[changed, usual].map((obs) => {
            const value = (v: number) =>
              id === "timing"
                ? clockLabel(v)
                : id === "carryover"
                  ? duration(v)
                  : String(v);
            return (
              <tr key={obs.date}>
                <th scope="row">
                  <time dateTime={obs.date}>
                    {prettyDate(obs.date, "long")}
                  </time>
                  <small>
                    {obs.changed ? questions[id].changed : questions[id].usual}
                  </small>
                </th>
                <td>
                  {value(obs.reading)}
                  <small>vs {value(obs.baseline)}</small>
                </td>
                {obs.sleep != null && <td>{duration(obs.sleep)}</td>}
                <td>
                  {id === "readiness" ? obs.outcome : withUnit(id, obs.outcome)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Evidence({
  item,
  close,
  initial,
  weight,
}: {
  item: Discovery;
  close: () => void;
  initial: number;
  weight: Weight;
}) {
  const { id, pairs } = item;
  const [position, setPosition] = useState(initial);
  const index = Math.max(0, Math.min(position, pairs.length - 1));
  const older = useRef<HTMLButtonElement>(null);
  const newer = useRef<HTMLButtonElement>(null);
  function move(offset: number) {
    const next = index + offset;
    if (next < 0 || next >= pairs.length) return;
    if (next === 0) newer.current?.focus({ preventScroll: true });
    if (next === pairs.length - 1)
      older.current?.focus({ preventScroll: true });
    setPosition(next);
  }
  const topic = topics[id];
  const question = questions[id];
  return (
    <Modal
      title={<Label id={id} />}
      close={close}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLSelectElement) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className="discoveryProof" style={accent(id)}>
        <h3>{topic.heading}</h3>
        {(["earlier", "recent"] as const).map((key) => {
          const { n, result } = item[key];
          return (
            <div className="row periodResult" key={key}>
              <div>
                {key === "earlier" ? "Earlier months" : "Last 90 days"}
                <small>{pairCount(n)}</small>
              </div>
              <strong>
                {result ? withUnit(id, result.delta, true) : "Too few pairs"}
              </strong>
            </div>
          );
        })}
        <p>{evidenceSummary(item)}</p>
        <details open={!pairs.length}>
          <summary>How it works</summary>
          <p>{topic.method}</p>
          <p>
            Usual is the middle value of at least 20 readings{" "}
            {id === "carryover"
              ? "in the 27 days before each stretch"
              : "in the previous 30 days"}
            . Each date is paired once with the nearest eligible earlier date
            within six weeks. We skip gaps and keep pairs in one period.
          </p>
          <p>
            In each period, at least two-thirds of pairs must agree. The average
            gap must stay at least {withUnit(id, question.floor)} even when one
            pair is removed. {topic.limit} These comparisons can’t establish
            cause.
          </p>
        </details>
        {pairs.length > 0 && (
          <>
            <div className="row exampleNav">
              <Picker
                label="Jump to pair"
                value={String(index)}
                change={(value) => setPosition(Number(value))}
                display={`Pair ${index + 1} of ${pairs.length}`}
              >
                {pairs
                  .map((pair, i) => (
                    <option key={pair.changed.date} value={i}>
                      {prettyDate(pair.changed.date, "long")} ·{" "}
                      {prettyDate(pair.usual.date, "long")}
                    </option>
                  ))
                  .reverse()}
              </Picker>
              <div>
                <button
                  type="button"
                  className="icon"
                  aria-label="Earlier pair"
                  ref={older}
                  disabled={index === 0}
                  onClick={() => move(-1)}
                >
                  <ChevronLeft />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label="Later pair"
                  ref={newer}
                  disabled={index === pairs.length - 1}
                  onClick={() => move(1)}
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
            <Records pair={pairs[index]} id={id} weight={weight} />
          </>
        )}
      </div>
    </Modal>
  );
}

function PairChart({
  item,
  inspect,
}: {
  item: Discovery;
  inspect: (index: number) => void;
}) {
  const { id, pairs, overall } = item;
  const question = questions[id];
  if (!overall) return null;
  const changes = pairs.map(difference);
  const scale = Math.max(...changes.map(Math.abs), 1);
  return (
    <div className="pairChart">
      <div className="pairMeans">
        {(["changed", "usual"] as const).map((key) => (
          <div key={key}>
            <small>{question[key]}</small>
            <strong>{withUnit(id, overall[key])}</strong>
          </div>
        ))}
      </div>
      <div className="row pairLegend">
        <span>{question.changed} vs. usual</span>
        <span>{withUnit(id, scale, true)}</span>
      </div>
      <div className="pairGraph">
        <button
          className="pairBars"
          type="button"
          aria-label="Inspect a pair"
          aria-haspopup="dialog"
          onClick={(e) => {
            const { left, width } = e.currentTarget.getBoundingClientRect();
            const offset = e.detail ? (e.clientX - left) / width : 1;
            inspect(
              Math.max(
                0,
                Math.min(Math.floor(offset * pairs.length), pairs.length - 1),
              ),
            );
          }}
        >
          {changes.map((value, i) => (
            <span key={pairs[i].changed.date} title={withUnit(id, value, true)}>
              <span
                style={{
                  height: `${(Math.abs(value) * 50) / scale}%`,
                  top: `${50 - (Math.max(0, value) * 50) / scale}%`,
                }}
              />
            </span>
          ))}
        </button>
        <span>0</span>
      </div>
      <div className="row pairLegend">
        <span>One bar per pair · Oldest first</span>
        <span>{withUnit(id, -scale)}</span>
      </div>
    </div>
  );
}

function Spotlight({
  item,
  selected,
  weight,
}: {
  item: Discovery;
  selected: boolean;
  weight: Weight;
}) {
  const [open, setOpen] = useState<number>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected) heading.current?.focus({ preventScroll: true });
  }, [selected]);
  return (
    <article className="panel discovery" style={accent(item.id)}>
      <div className="row">
        <Label id={item.id} />
        <small>
          {pairCount(item.pairs.length)}
          {!!item.pairs.length &&
            (item.earlier.n ? " · Past year" : " · Last 90 days")}
        </small>
      </div>
      <h2 tabIndex={-1} ref={heading}>
        {questions[item.id].question}
      </h2>
      <p>{takeaway(item)}</p>
      <PairChart item={item} inspect={setOpen} />
      <footer className="row">
        <button
          type="button"
          className="link"
          aria-haspopup="dialog"
          onClick={() => setOpen(item.pairs.length - 1)}
        >
          {item.pairs.length ? "See why" : "How it works"} <ChevronRight />
        </button>
        <small>{resultLabel(item)}</small>
      </footer>
      {open != null && (
        <Evidence
          item={item}
          weight={weight}
          initial={open}
          close={() => setOpen(undefined)}
        />
      )}
    </article>
  );
}

export function Discoveries({
  results,
  selection,
  weight,
}: {
  results: Discovery[];
  selection?: string;
  weight: Weight;
}) {
  const selected = results.find((p) => p.id === selection);
  const item = selected ?? results[0];
  return (
    <section className="discoveries" aria-label="Personal discoveries">
      <Spotlight
        key={item.id}
        item={item}
        selected={!!selected}
        weight={weight}
      />
      {results.length > 1 && (
        <aside>
          <h2>Other questions</h2>
          {results
            .filter((p) => p !== item)
            .map((p) => {
              const { icon: Icon } = topics[p.id];
              return (
                <a href={`#insights/${p.id}`} key={p.id} style={accent(p.id)}>
                  <span className="discoveryIcon">
                    <Icon />
                  </span>
                  <div>
                    <small>
                      {questions[p.id].label} · {pairCount(p.pairs.length)}
                    </small>
                    <strong>{questions[p.id].question}</strong>
                  </div>
                  <ChevronRight />
                </a>
              );
            })}
        </aside>
      )}
    </section>
  );
}
