import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Brain, ChevronLeft, ChevronRight } from "lucide-react";
import type {
  PatternId,
  PersonalPattern,
  personalPatterns,
} from "../lib/insights";
import {
  describePattern,
  periodResult,
  sampleLabel,
  topics,
} from "./pattern-copy";
import { PatternChart, PatternExample } from "./pattern-chart";
import { Modal, Picker } from "./shared";

function accent(id: PatternId) {
  return { "--pattern": topics[id].color } as CSSProperties;
}

function Label({ id }: { id: PatternId }) {
  const { label, icon: Icon } = topics[id];
  return (
    <span className="patternLabel" style={accent(id)}>
      <Icon />
      {label}
    </span>
  );
}

function Evidence({
  item,
  close,
}: {
  item: PersonalPattern;
  close: () => void;
}) {
  const [date, setDate] = useState<string>();
  const position = item.rows.findIndex((r) => r.date === date);
  const index = position === -1 ? item.rows.length - 1 : position;
  const choices = useMemo(() => {
    const format = new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeZone: "UTC",
    });
    return item.rows
      .map((r) => (
        <option key={r.date} value={r.date}>
          {format.format(new Date(r.date))}
        </option>
      ))
      .reverse();
  }, [item.rows]);
  const older = useRef<HTMLButtonElement>(null);
  const newer = useRef<HTMLButtonElement>(null);
  const individual = item.id === "steps" || item.id === "clarity";
  const topic = topics[item.id];
  function move(offset: number) {
    const next = index + offset;
    if (next < 0 || next >= item.rows.length) return;
    if (next === 0) newer.current?.focus({ preventScroll: true });
    if (next === item.rows.length - 1)
      older.current?.focus({ preventScroll: true });
    setDate(item.rows[next].date);
  }
  return (
    <Modal
      title={<Label id={item.id} />}
      close={close}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLSelectElement) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className="patternProof" style={accent(item.id)}>
        <h3>{topic.evidence}</h3>
        {(["earlier", "recent"] as const).map((key) => (
          <div className="row periodResult" key={key}>
            <div>
              {key === "earlier" ? "Earlier months" : "Last 90 days"}
              <small>
                {sampleLabel(
                  item,
                  key === "earlier" ? item.earlierCount : item.recentCount,
                )}
              </small>
            </div>
            <strong>{periodResult(item, key)}</strong>
          </div>
        ))}
        <p>{describePattern(item).takeaway}</p>
        <details>
          <summary>How it works</summary>
          <p>
            {topic.method} We skip gaps and keep each comparison in one period.
            The results don’t establish cause.
          </p>
        </details>
        <div className="row exampleNav">
          <Picker
            label="Jump to date"
            value={item.rows[index].date}
            change={setDate}
            display={`${individual ? "Day" : "Pair"} ${index + 1} of ${item.rows.length}`}
          >
            {choices}
          </Picker>
          <div>
            <button
              type="button"
              className="icon"
              aria-label="Earlier comparison"
              ref={older}
              disabled={index === 0}
              onClick={() => move(-1)}
            >
              <ChevronLeft />
            </button>
            <button
              type="button"
              className="icon"
              aria-label="Later comparison"
              ref={newer}
              disabled={index === item.rows.length - 1}
              onClick={() => move(1)}
            >
              <ChevronRight />
            </button>
          </div>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <PatternExample item={item} index={index} />
        </div>
      </div>
    </Modal>
  );
}

function Spotlight({
  item,
  selected,
}: {
  item: PersonalPattern;
  selected: boolean;
}) {
  const [open, setOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { title, lead, note } = describePattern(item);
  useEffect(() => {
    if (selected) heading.current?.focus({ preventScroll: true });
  }, [selected]);
  return (
    <article className="panel spotlight" style={accent(item.id)}>
      <div className="row">
        <Label id={item.id} />
        <small>
          {item.earlierCount ? "Past year" : "Last 90 days"} ·{" "}
          {sampleLabel(item)}
        </small>
      </div>
      <h2 tabIndex={-1} ref={heading}>
        {title}
      </h2>
      <p>{lead}</p>
      <PatternChart item={item} />
      <footer className="row">
        <button
          type="button"
          className="link"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          See why <ChevronRight />
        </button>
        <small>{note}</small>
      </footer>
      {open && <Evidence item={item} close={() => setOpen(false)} />}
    </article>
  );
}

export function Patterns({
  results,
  selection,
}: {
  results: ReturnType<typeof personalPatterns>;
  selection?: string;
}) {
  const { patterns, matches, rated, late } = results;
  const selected = patterns.find((p) => p.id === selection);
  const item = selected ?? matches[0] ?? patterns[0];
  const others = patterns.filter((p) => p !== item);
  const learning = rated > 0 && !patterns.some((p) => p.id === "clarity");
  return (
    <section
      className="personalPatterns"
      aria-label="Patterns over the past year"
    >
      <Spotlight key={item.id} item={item} selected={!!selected} />
      {(!!others.length || learning) && (
        <aside>
          {!!others.length && (
            <>
              <h2>More patterns</h2>
              {others.map((p) => {
                const { label, icon: Icon } = topics[p.id];
                return (
                  <a href={`#insights/${p.id}`} key={p.id} style={accent(p.id)}>
                    <span className="patternIcon">
                      <Icon />
                    </span>
                    <div>
                      <small>{label}</small>
                      <strong>{describePattern(p).row}</strong>
                    </div>
                    <ChevronRight />
                  </a>
                );
              })}
            </>
          )}
          {learning && (
            <section className="patternLearning">
              <span className="patternLabel">
                <Brain /> Still learning
              </span>
              <h3>{topics.clarity.question}</h3>
              <p>
                {rated === 1
                  ? "One check-in so far."
                  : `Check-ins after late nights ${late} · Other nights ${rated - late}.`}{" "}
                Too few to compare.
              </p>
            </section>
          )}
        </aside>
      )}
    </section>
  );
}
