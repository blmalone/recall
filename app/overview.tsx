import { useState, useEffect } from "react";
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  Check,
  Clock3,
  Footprints,
  Heart,
  HeartPulse,
  LoaderCircle,
  Moon,
  Wind,
  ZoomIn,
} from "lucide-react";
import { prettyDate, shift, days } from "../lib/calendar";
import { type Metric, type Model, format, baseline } from "../lib/metrics";
import {
  convertKg,
  type Exercise,
  type Weight,
  type Workout,
} from "../lib/types";
import { api, message, type Controls } from "./client";
import {
  DateNav,
  EarlierReadings,
  Picker,
  Modal,
  MetricOptions,
} from "./shared";
import { Chart } from "./chart";
import { GettingStarted } from "./settings";
import { TodayPulse } from "./pulse";

function Gauge({ score, color }: { score?: number; color: string }) {
  const fill = Math.min(100, Math.max(0, score ?? 0));
  return (
    <svg viewBox="0 0 112 106" className="gauge" aria-hidden="true">
      <g transform="rotate(125 56 56)">
        <circle
          cx="56"
          cy="56"
          r="47"
          pathLength="360"
          strokeDasharray="290 360"
          strokeWidth="7"
          stroke="var(--track)"
          fill="none"
          strokeLinecap="round"
        />
        {!!fill && (
          <circle
            className="arc"
            cx="56"
            cy="56"
            r="47"
            pathLength="360"
            strokeDasharray={fill * 2.9 + " 360"}
            strokeWidth="7"
            stroke={color}
            fill="none"
            strokeLinecap="round"
          />
        )}
        <circle
          cx="56"
          cy="56"
          r="37"
          pathLength="360"
          strokeDasharray=".85 4.15"
          strokeDashoffset=".25"
          strokeWidth="3"
          stroke={color}
          opacity=".37"
          fill="none"
          style={{
            clipPath:
              "polygon(50% 50%, 100% 50%, 100% 100%, 0 100%,0 0, 69% 0)",
          }}
        />
      </g>
      <text
        textAnchor="middle"
        x="56"
        y="66"
        fontSize="32"
        fontWeight="520"
        fill="var(--text)"
        letterSpacing="-1.8"
      >
        {score ?? "—"}
      </text>
    </svg>
  );
}
function Change({ metric, date }: { metric: Metric; date: string }) {
  const { avg, n } = baseline(metric, date),
    value = metric.values[date];
  const delta = avg != null && value != null ? value - avg : undefined;
  return (
    <span className="baseline" title={n + " previous days with a reading"}>
      <span>Avg {format(metric, avg, false, true)}</span>
      {delta != null && (
        <span className="change" style={{ color: metric.color }}>
          {format(metric, delta, true, true)}
        </span>
      )}
    </span>
  );
}
function Scores({
  model,
  date,
  trend,
}: {
  model: Model;
  date: string;
  trend: Controls["trend"];
}) {
  return (
    <div className="scores">
      {["readiness", "sleepScore", "activity"].map((id) => {
        const m = model.metrics[id];
        return (
          <button
            className={"score panel " + id}
            type="button"
            key={id}
            onClick={() => trend(m.id, date)}
            disabled={!Object.keys(m.values).length}
          >
            <Gauge score={m.values[date]} color={m.color} />
            <div className="scoreText">
              <h2>{m.name}</h2>
              <Change metric={m} date={date} />
            </div>
            <ArrowUpRight />
          </button>
        );
      })}
    </div>
  );
}
function Signals({
  model,
  date,
  trend,
}: {
  model: Model;
  date: string;
  trend: Controls["trend"];
}) {
  const stats = [
    ["sleep", Moon],
    ["hrv", HeartPulse],
    ["rhr", Heart],
    ["steps", Footprints],
    ["stress", Activity],
    ["respiration", Wind],
  ] as const;
  return (
    <section className="panel signals">
      <div className="row">
        <h2>Daily metrics</h2>
        <small>30-day avg</small>
      </div>
      {stats.map(([key, Icon]) => {
        const m = model.metrics[key];
        const { avg, n } = baseline(m, date);
        return (
          <button
            key={key}
            type="button"
            onClick={() => trend(key, date)}
            disabled={!Object.keys(m.values).length}
          >
            <span>
              <Icon style={{ color: m.color }} />
              {m.name}
            </span>
            <b>{format(m, m.values[date])}</b>
            <span title={n + " prior readings"}>{format(m, avg)}</span>
          </button>
        );
      })}
    </section>
  );
}

function Preview({
  model,
  date,
  trend,
}: {
  model: Model;
  date: string;
  trend: Controls["trend"];
}) {
  const [selected, setSelected] = useState("sleep");
  const list = model.available.filter((m) => m.group === "Oura");
  if (!list.length) return null;
  const m = list.find((m) => m.id === selected) ?? list[0];
  const dates = days(shift(date, -29), date);
  const { avg, n } = baseline(m, date);
  return (
    <section className="panel preview">
      <div className="row">
        <Picker label="Overview metric" change={setSelected} value={m.id}>
          <MetricOptions list={list} />
        </Picker>
        <button
          className="link"
          type="button"
          onClick={() => trend(m.id, date)}
        >
          Trends <ArrowUpRight />
        </button>
      </div>
      <div className="previewValue">
        <strong>{format(m, m.values[date])}</strong>{" "}
        <small>
          30-day avg <b>{format(m, avg)}</b>
        </small>
      </div>
      <Chart key={date + m.id} dates={dates} primary={m} small />
      <small>Average based on {n} of the previous 30 days</small>
    </section>
  );
}
function HabitReport({
  model,
  date,
  trend,
  setDate,
}: {
  model: Model;
  date: string;
  trend: Controls["trend"];
  setDate: (d: string) => void;
}) {
  const m = model.metrics.logged;
  const dates = days(shift(date, -29), date);
  const last = Object.keys(m.values)
    .filter((d) => d <= date)
    .sort()
    .at(-1);
  const reportDate = last ?? date;
  const { avg, n } = baseline(m, reportDate);
  return (
    <section className="panel habitReport">
      <div>
        <div className="eyebrow">
          Habits logged{last && last !== date ? " · " + prettyDate(last) : ""}
        </div>
        <strong>{format(m, m.values[reportDate], false, true)}</strong>
        <p title={n + " previous days with entries"}>
          30-day avg <b>{format(m, avg, false, true)}</b>
        </p>
        <button
          className="link"
          type="button"
          onClick={() => trend("logged", date)}
        >
          View trends <ArrowUpRight />
        </button>
      </div>
      <div>
        <Chart key={date} primary={m} dates={dates} small />
      </div>
      {last && last !== date && (
        <div className="noEntries">
          No habit entries for{" "}
          {date === model.today ? "today" : prettyDate(date)} yet.{" "}
          <button className="link" type="button" onClick={() => setDate(last)}>
            View {prettyDate(last)}
            <ChevronRight />
          </button>
        </div>
      )}
    </section>
  );
}
function Consistency({
  model,
  date,
  trend,
}: {
  model: Model;
  date: string;
  trend: Controls["trend"];
}) {
  const dates = days(shift(date, -29), date);
  const top = model.data.habits
    .map((h) => ({ h, n: dates.filter((d) => h.values[d] > 0).length }))
    .filter((row) => row.n)
    .sort((a, b) => b.n - a.n)
    .slice(0, 6);
  if (!top.length) return null;
  return (
    <section className="panel training frequency">
      <div className="row">
        <h2>Most logged</h2>
        <small>Last 30 days</small>
      </div>
      {top.map(({ h, n }) => (
        <button
          key={h.id}
          type="button"
          onClick={() => trend("habit:" + h.id, date)}
        >
          <span className="row">
            <span>{h.name}</span>
            <small>
              {n} {n === 1 ? "day" : "days"}
            </small>
          </span>
          <span className="bar">
            <span style={{ width: (n / 30) * 100 + "%" }} />
          </span>
        </button>
      ))}
    </section>
  );
}
function HabitGrid({
  model,
  date,
  setDate,
  trend,
}: {
  model: Model;
  date: string;
  setDate: (day: string) => void;
  trend: Controls["trend"];
}) {
  const dates = days(shift(date, -6), date);
  const [all, setAll] = useState(false);
  const habits = model.data.habits;
  if (!habits.length) return null;
  const count = (h: (typeof habits)[number]) =>
    dates.filter((d) => h.values[d] > 0).length;
  const ordered = [...habits].sort(
    (a, b) =>
      Number(!!a.archived) - Number(!!b.archived) || count(b) - count(a),
  );
  return (
    <section className="panel habits">
      <div className="row">
        <h2>Habit log</h2>
        <small>Last 7 days</small>
      </div>
      <div className="week">
        <span />
        {dates.map((d) => (
          <button
            type="button"
            key={d}
            title={prettyDate(d, "long")}
            onClick={() => setDate(d)}
          >
            {prettyDate(d, "weekday").slice(0, 1)}
          </button>
        ))}
      </div>
      {ordered.slice(0, all ? undefined : 6).map((h) => {
        const m = model.metrics["habit:" + h.id];
        const value = h.values[date];
        return (
          <button
            className="week habitRow"
            key={h.id}
            type="button"
            disabled={!Object.keys(m.values).length}
            onClick={() => trend(m.id, date)}
          >
            <span>
              {h.name}
              <small>
                {value === 1 && !m.unit
                  ? "Logged"
                  : value != null
                    ? format(m, value)
                    : h.archived
                      ? "Archived"
                      : "No entry"}
              </small>
            </span>
            {dates.map((d) => {
              const n = h.values[d];
              return (
                <span
                  key={d}
                  title={prettyDate(d) + " · " + format(m, n)}
                  role="img"
                  aria-label={prettyDate(d) + " " + format(m, n)}
                  className={n > 0 ? "logged" : n === 0 ? "zero" : ""}
                >
                  {n > 0 ? <Check /> : n === 0 ? "0" : "·"}
                </span>
              );
            })}
          </button>
        );
      })}
      {ordered.length > 6 && (
        <button
          type="button"
          className="link expand"
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : "All " + ordered.length + " habits"}
        </button>
      )}
    </section>
  );
}
function weightLabel(kg: number, unit: Weight) {
  return (
    convertKg(kg, unit).toLocaleString("en-US", { maximumFractionDigits: 2 }) +
    " " +
    unit
  );
}
function Session({
  item,
  unit,
  close,
}: {
  item: Workout;
  unit: Weight;
  close: () => void;
}) {
  const [data, setData] = useState<Exercise[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<{ exercises: Exercise[] }>(
      { op: "workout", id: item.id },
      controller.signal,
    )
      .then((v) => setData(v.exercises))
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      });
    return () => controller.abort();
  }, [item.id]);
  return (
    <Modal title={item.title} close={close}>
      <small>
        {Math.round(item.minutes)} min · {item.sets} sets · {item.reps} reps ·{" "}
        {weightLabel(item.volume, unit)} lifted
      </small>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <LoaderCircle className="spin" />
      ) : !data.length ? (
        <p>No exercises recorded.</p>
      ) : (
        data.map((ex, i) => (
          <div className="exercise" key={i}>
            <h3>{ex.name}</h3>
            {ex.sets.map((s, j) => (
              <div className="row" key={j}>
                <small>
                  Set {j + 1}
                  {s.type !== "normal" ? " · " + s.type : ""}
                </small>
                <b>
                  {[
                    s.kg != null ? weightLabel(s.kg, unit) : "",
                    s.reps != null ? s.reps + " reps" : "",
                    s.seconds != null ? s.seconds + " s" : "",
                    s.meters != null ? s.meters + " m" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </b>
              </div>
            ))}
          </div>
        ))
      )}
    </Modal>
  );
}
function Training({
  model,
  date,
  trend,
}: {
  model: Model;
  date: string;
  trend: Controls["trend"];
}) {
  const [item, setItem] = useState<Workout>();
  const [count, setCount] = useState(4);
  const list = Object.keys(model.sessions)
    .sort()
    .reverse()
    .filter((d) => d <= date)
    .flatMap((d) => model.sessions[d].map((w) => ({ w, d })));
  if (!model.data.sources.hevy) return null;
  return (
    <section className="panel training">
      <div className="row">
        <h2>Training</h2>
        {!!list.length && (
          <button
            className="link"
            type="button"
            onClick={() => trend("volume", date)}
          >
            Volume <ArrowUpRight />
          </button>
        )}
      </div>
      {!list.length ? (
        <p>No workouts logged through {prettyDate(date, "long")}.</p>
      ) : (
        list.slice(0, count).map(({ w, d }) => (
          <button
            type="button"
            key={w.id}
            className="session"
            onClick={() => setItem(w)}
          >
            <span className="stamp" title={prettyDate(d, "long")}>
              <small>{prettyDate(d).split(" ")[0]}</small>
              {prettyDate(d, "number")}
            </span>
            <span className="workoutTitle">
              {w.title}
              <small>
                <Clock3 />
                {Math.round(w.minutes)} min · {w.sets} sets ·{" "}
                {weightLabel(w.volume, model.data.settings.weight)}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))
      )}
      {list.length > count && (
        <button
          type="button"
          className="link expand"
          onClick={() => setCount(count + 10)}
        >
          Show earlier workouts
        </button>
      )}
      {item && (
        <Session
          item={item}
          unit={model.data.settings.weight}
          close={() => setItem(undefined)}
        />
      )}
    </section>
  );
}
export function Overview({ model, open, trend, sync, busy }: Controls) {
  const { data, today, first, latest, hasRing } = model;
  const [chosen, setDate] = useState("");
  const connected = data.sources.oura;
  const min =
    connected?.connected && !connected.full && first > "2013-01-01"
      ? "2013-01-01"
      : first;
  const date = chosen && chosen <= today && chosen >= min ? chosen : today;
  const ringDays = Object.keys(data.ring)
    .filter((d) => d <= date)
    .sort();
  const latestRing = ringDays.at(-1);
  if (!latest && !data.habits.length && !data.sources.hevy && !connected)
    return <GettingStarted model={model} open={open} />;
  return (
    <>
      <div className="pageTitle overviewTitle">
        <div>
          <h1>Overview</h1>
          <p>
            <span className="longDate">{prettyDate(date, "full")}</span>
            <span className="shortDate">
              {prettyDate(date, "weekday")}, {prettyDate(date, "long")}
            </span>
          </p>
        </div>
        <div className="dateTools">
          {date !== today && (
            <button
              type="button"
              className="link goToday"
              onClick={() => setDate("")}
            >
              Today
            </button>
          )}
          <DateNav today={today} min={min} value={date} set={setDate} />
        </div>
      </div>
      <EarlierReadings
        model={model}
        sync={sync}
        busy={busy}
        from={shift(date, -30)}
      />
      {connected && !hasRing && (
        <div className="missingDay" role="status">
          {busy === "oura" ? (
            "Loading Oura readings…"
          ) : (
            <>
              No Oura readings loaded.{" "}
              <button
                disabled={!!busy}
                type="button"
                className="link"
                onClick={() => sync("oura", true)}
              >
                Load full history
              </button>
            </>
          )}
        </div>
      )}
      {hasRing && (
        <>
          {!data.ring[date] && (
            <div className="missingDay">
              No Oura readings for this day.{" "}
              {latestRing && (
                <button
                  type="button"
                  className="link"
                  onClick={() => setDate(latestRing)}
                >
                  View {prettyDate(latestRing)} <ChevronRight />
                </button>
              )}
            </div>
          )}
          <Scores model={model} date={date} trend={trend} />
          {date === today &&
            connected?.trace?.day === today &&
            connected.trace.points.length > 0 && (
              <TodayPulse trace={connected.trace} zone={data.settings.zone} />
            )}
          <div className="dailyLayout">
            <Preview model={model} date={date} trend={trend} />
            <Signals model={model} date={date} trend={trend} />
          </div>
        </>
      )}
      {!hasRing && data.habits.length > 0 && (
        <HabitReport
          model={model}
          date={date}
          setDate={setDate}
          trend={trend}
        />
      )}
      <div className="pair activityPair">
        <HabitGrid model={model} date={date} setDate={setDate} trend={trend} />
        {!data.sources.hevy && !hasRing && (
          <Consistency model={model} date={date} trend={trend} />
        )}
        <Training model={model} date={date} trend={trend} />
      </div>
      {!hasRing && !connected && (
        <section className="panel nudge">
          <ZoomIn />
          <div>
            <h3>See your recovery alongside your routine</h3>
            <p>Oura provides sleep, activity, stress and overnight readings.</p>
          </div>
          <button className="button" type="button" onClick={() => open("oura")}>
            Connect Oura
          </button>
        </section>
      )}
      {hasRing && (
        <p className="afterword">
          Scores and daily metrics use available readings from the previous 30
          days. Today’s values can change as Oura syncs.
        </p>
      )}
    </>
  );
}
