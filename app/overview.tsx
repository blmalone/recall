import { Fragment, type ReactNode, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  SlidersHorizontal,
  Footprints,
  Heart,
  HeartPulse,
  Moon,
  Wind,
  ZoomIn,
} from "lucide-react";
import { prettyDate, shift, days } from "../lib/calendar";
import { type Metric, type Model, format, baseline } from "../lib/metrics";
import { overviewOrder, type OverviewSection } from "../lib/overview-order";
import { ArrangeOverview } from "./arrange-overview";
import { DailyBrief } from "./daily-brief";
import { overnight } from "../lib/overnight";
import type { Controls } from "./client";
import { Training } from "./training";
import { OuraActivities } from "./activities";
import { DateNav, EarlierReadings, Picker, MetricOptions } from "./shared";
import { Chart } from "./chart";
import { TodayPulse } from "./pulse";
import { QuickMood } from "./mood";
import { FocusStrip } from "./focus-strip";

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
export function Overview({
  saveOrder,
  ...controls
}: Controls & { saveOrder: (order: OverviewSection[]) => Promise<void> }) {
  const [arranging, setArranging] = useState(false);
  const { model, open, trend, sync, busy } = controls;
  const { data, today, first, hasRing } = model;
  const [chosen, setDate] = useState("");
  const connected = data.sources.oura;
  const min =
    connected?.connected && !connected.full && first > "2013-01-01"
      ? "2013-01-01"
      : first;
  const earliest = [min, shift(today, -6)].sort()[0];
  const date = chosen && chosen <= today && chosen >= earliest ? chosen : today;
  const ringDays = Object.keys(data.ring)
    .filter((d) => d <= date)
    .sort();

  const latestRing = ringDays.at(-1);
  const ringNote = useMemo(() => overnight(model), [model]);
  const order = overviewOrder(data.member, data.settings.overviewOrder);
  const sections: Record<OverviewSection, ReactNode> = {
    brief: date === today && (data.dailyBrief || ringNote) && (
      <DailyBrief
        key={
          today +
          "/" +
          data.viewTag +
          "/" +
          data.dailyBrief?.enabled +
          "/" +
          data.dailyBrief?.scope +
          "/" +
          data.dailyBrief?.oura
        }
        {...controls}
        ring={ringNote}
      />
    ),
    focus: (date === today ||
      data.focus?.[date] ||
      data.workRatings?.[date]) && <FocusStrip {...controls} date={date} />,
    mood: (
      <QuickMood
        key={date}
        model={model}
        day={date}
        recordJournal={controls.recordJournal}
        reload={controls.reload}
        selectOverview={(next) => setDate(next === today ? "" : next)}
      />
    ),
    scores: hasRing && <Scores model={model} date={date} trend={trend} />,
    pulse: hasRing &&
      date === today &&
      connected?.trace?.day === today &&
      connected.trace.points.length > 0 && (
        <TodayPulse trace={connected.trace} zone={data.settings.zone} />
      ),
    training: data.sources.hevy && (
      <Training key={date} model={model} date={date} trend={trend} />
    ),
    metrics: hasRing && <Signals model={model} date={date} trend={trend} />,
    activities: connected?.activities?.some((a) => a.day <= date) && (
      <OuraActivities key={date} controls={controls} date={date} />
    ),
    trend: hasRing && model.available.some((m) => m.group === "Oura") && (
      <Preview model={model} date={date} trend={trend} />
    ),
  };
  const available = order.filter((id) => sections[id]);
  return (
    <>
      <div className="pageTitle overviewTitle">
        <div>
          <div className="overviewHeading">
            <h1>Overview</h1>
            {available.length > 1 && (
              <button
                className="link arrangeButton"
                type="button"
                aria-label="Arrange overview"
                title="Arrange overview"
                onClick={() => setArranging(true)}
              >
                <SlidersHorizontal />
                <span>Arrange</span>
              </button>
            )}
          </div>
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
          <DateNav today={today} min={earliest} value={date} set={setDate} />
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
      {hasRing && !data.ring[date] && (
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
      <div className="overviewStack">
        {available.map((id) => (
          <Fragment key={id}>{sections[id]}</Fragment>
        ))}
      </div>
      {arranging && (
        <ArrangeOverview
          order={order}
          defaults={overviewOrder(data.member)}
          available={available}
          close={() => setArranging(false)}
          save={saveOrder}
        />
      )}
      {!hasRing && !data.sources.hevy && !!data.habits.length && (
        <div className="panel habitFallback">
          <b>HabitKit connected</b>
          <button
            type="button"
            className="link"
            onClick={() => trend("logged", date)}
          >
            View in Trends <ArrowUpRight />
          </button>
        </div>
      )}
      {!hasRing &&
        !connected &&
        (!data.habits.length && !data.sources.hevy ? (
          <a className="panel connectOptional" href="#settings">
            <span>
              <b>Connect your data</b>
              <small>Oura, Hevy &amp; HabitKit · Optional</small>
            </span>
            <ChevronRight />
          </a>
        ) : (
          <section className="panel nudge">
            <ZoomIn />
            <div>
              <h3>See your recovery alongside your routine</h3>
              <p>
                Oura provides sleep, activity, stress and overnight readings.
              </p>
            </div>
            <button
              className="button"
              type="button"
              onClick={() => open("oura")}
            >
              Connect Oura
            </button>
          </section>
        ))}
      {hasRing && (
        <p className="afterword">
          Averages use the previous 30 days. Missing readings are excluded.
        </p>
      )}
    </>
  );
}
