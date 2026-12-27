import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type KeyboardEventHandler,
} from "react";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Grid2x2Check,
  X,
} from "lucide-react";
import { prettyDate, shift } from "../lib/calendar";
import type { Provider } from "../lib/types";
import type { Metric } from "../lib/metrics";
import type { Controls } from "./client";

// Fetch older history only when an open view needs it. A failed request can
// be retried explicitly without triggering a chain of automatic requests.
export function EarlierReadings({
  model,
  busy,
  sync,
  from,
}: Pick<Controls, "model" | "busy" | "sync"> & { from: string }) {
  const source = model.data.sources.oura;
  const needed = !!(
    source?.connected &&
    source.from &&
    !source.full &&
    from < source.from
  );
  const started = useRef("");
  const full = from <= "2013-01-01";
  useEffect(() => {
    if (!needed) started.current = "";
    else if (started.current !== from && !busy) {
      started.current = from;
      sync("oura", full, full ? undefined : from);
    }
  }, [needed, busy, sync, from, full]);
  if (!needed) return null;
  return (
    <div className="missingDay" role="status">
      {busy ? (
        "Loading earlier Oura readings…"
      ) : (
        <>
          Earlier readings are missing.{" "}
          <button
            type="button"
            className="link"
            onClick={() => sync("oura", full, full ? undefined : from)}
          >
            Retry
          </button>
        </>
      )}
    </div>
  );
}

export function Brand() {
  return (
    <a className="brand" href="#overview" aria-label="Baseline home">
      <svg viewBox="0 0 92 60" width="34" height="26" aria-hidden="true">
        <path
          fill="currentColor"
          d="M2 52L27 9Q30 4 33 9L38 18L18 52ZM27 52L53 6Q57 -1 61 6L88 52H71L57 28L43 52Z"
        />
      </svg>
      Baseline
    </a>
  );
}
export function Orbit() {
  const id = useId();
  return (
    <svg
      className="orbit"
      viewBox="-230 -195 460 390"
      aria-hidden="true"
      fill="none"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#76eecc" />
          <stop offset=".45" stopColor="#8ddccc" />
          <stop offset=".75" stopColor="#a89ee8" />
          <stop offset="1" stopColor="#7b96ff" />
        </linearGradient>
      </defs>
      {Array.from({ length: 56 }, (_, i) => {
        const a = i / 55;
        return (
          <ellipse
            key={i}
            cx={Math.sin(a * 5.5) * 21}
            cy={-10 * Math.cos(a * 5)}
            rx={170 - a * 18}
            ry={120 - a * 50}
            transform={`rotate(${a * 165 - 65})`}
            stroke={`url(#${id})`}
            strokeWidth={0.85}
            opacity={0.25 + a * 0.58}
          />
        );
      })}
    </svg>
  );
}
export function SourceMark({ source }: { source: Provider }) {
  return (
    <span className={`sourceMark ${source}`} aria-hidden="true">
      {source === "hevy" ? (
        <Dumbbell />
      ) : source === "habitkit" ? (
        <Grid2x2Check />
      ) : (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="12" cy="13" r="8.5" />
          <path d="M9 1h6" />
        </svg>
      )}
    </span>
  );
}
export function Modal({
  title,
  close,
  children,
  backdropClose = true,
  onKeyDown,
}: {
  title: ReactNode;
  close: () => void;
  children: ReactNode;
  backdropClose?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  // Close before React removes the dialog so the browser restores focus.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onPointerDown={(e) => {
        if (backdropClose && e.target === ref.current) close();
      }}
    >
      <div className="modal">
        <div className="row">
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            aria-label="Close"
            className="icon"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Picker({
  label,
  value,
  display,
  change,
  children,
  disabled = false,
}: {
  label: string;
  value: string;
  display?: string;
  change: (value: string) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="picker">
      {display && (
        <span className="pickerDisplay" aria-hidden="true">
          {display}
        </span>
      )}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => change(e.target.value)}
        disabled={disabled}
      >
        {children}
      </select>
      <ChevronDown aria-hidden="true" />
    </div>
  );
}
export function MetricOptions({ list }: { list: Metric[] }) {
  const sections = Array.from(new Set(list.map((m) => m.section ?? m.group)));
  return sections.map((group) => {
    const items = list.filter((m) => (m.section ?? m.group) === group);
    return items.length ? (
      <optgroup
        key={group}
        label={
          group === "Focus"
            ? "Past focus results"
            : group === "Mood"
              ? "Check-ins"
              : group
        }
      >
        {items.map((m) => (
          <option value={m.id} key={m.id}>
            {m.name}
          </option>
        ))}
      </optgroup>
    ) : null;
  });
}
export function DateNav({
  label = "Overview date",
  value,
  set,
  today,
  min,
}: {
  value: string;
  set: (v: string) => void;
  label?: string;
  today: string;
  min: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="datenav">
      <button
        className="icon"
        type="button"
        disabled={value <= min}
        aria-label="Previous day"
        onClick={() => set(shift(value, -1))}
      >
        <ChevronLeft />
      </button>
      <label className="datefield">
        <CalendarDays />
        <span>
          {value === today
            ? "Today"
            : prettyDate(
                value,
                value.slice(0, 4) === today.slice(0, 4) ? "short" : "long",
              )}
        </span>
        <input
          aria-label={label}
          type="date"
          value={value}
          ref={ref}
          min={min}
          max={today}
          onChange={(e) => {
            if (e.target.value >= min && e.target.value <= today)
              set(e.target.value);
          }}
          onClick={() => {
            try {
              ref.current?.showPicker();
            } catch {}
          }}
        />
      </label>
      <button
        className="icon"
        type="button"
        disabled={value >= today}
        aria-label="Next day"
        onClick={() => set(shift(value, 1))}
      >
        <ChevronRight />
      </button>
    </div>
  );
}
export function Empty({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <section className="panel empty">
      <h2>{title}</h2>
      <p>{description}</p>
      <a className="button" href="#settings">
        Manage sources <ArrowUpRight />
      </a>
    </section>
  );
}
type Range = { from: string; to: string; period: string };
export function preset(period: string, end: string, first: string): Range {
  const from = period === "all" ? first : shift(end, 1 - Number(period));
  return { from: from > end ? end : from, to: end, period };
}
export function RangeSelect({
  range,
  end,
  first,
  change,
}: {
  range: Range;
  end: string;
  first: string;
  change: (r: Range) => void;
}) {
  return (
    <div className="ranges">
      <div className="segmented">
        {["7", "30", "90", "365", "all", "custom"].map((p, i) => (
          <button
            key={p}
            type="button"
            aria-pressed={range.period === p}
            onClick={() =>
              change(
                p === "custom"
                  ? { ...range, period: p }
                  : preset(p, end, first),
              )
            }
          >
            {["7D", "30D", "90D", "1Y", "All", "Custom"][i]}
          </button>
        ))}
      </div>
      {range.period === "custom" && (
        <div className="customDates">
          {(["from", "to"] as const).map((key) => (
            <label key={key}>
              {key === "from" ? "From" : "To"}
              <input
                aria-label={key === "from" ? "From" : "To"}
                type="date"
                min="2000-01-01"
                max={end}
                value={range[key]}
                onChange={(e) => {
                  const date = e.target.value;
                  if (
                    !date ||
                    date > "2099-12-31" ||
                    date < "2000-01-01" ||
                    date > end
                  )
                    return;
                  const r = { ...range, [key]: date };
                  if (r.from > r.to) r[key === "to" ? "from" : "to"] = date;
                  change(r);
                }}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
