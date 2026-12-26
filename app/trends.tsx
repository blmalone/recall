import { useState } from "react";
import { ArrowLeftRight, Plus, X } from "lucide-react";
import { days, prettyDate } from "../lib/calendar";
import { activityMeasures } from "../lib/activities";
import {
  clarityCounts,
  format,
  formatDay,
  focusByInput,
  missingMeasurement,
  summary,
  trainingTotal,
  groupTrend,
  type Metric,
} from "../lib/metrics";
import { Chart, secondColor } from "./chart";
import {
  EarlierReadings,
  Empty,
  RangeSelect,
  Picker,
  MetricOptions,
  preset,
} from "./shared";
import type { Controls, TrendSelection } from "./client";

function MetricControl({
  m,
  measures,
  selectedKey,
  selected,
  measure,
  color,
  list,
  change,
  overlay,
  remove,
}: {
  m: Metric;
  measures: { label: string; key: string }[];
  selectedKey?: string;
  selected: Metric;
  measure: (id: string) => void;
  color: string;
  list: Metric[];
  change: (id: string) => void;
  overlay?: boolean;
  remove?: () => void;
}) {
  return (
    <div className="metricControl">
      <span className="dot" style={{ background: color }} />
      <Picker
        label={overlay ? "Comparison metric" : "Primary metric"}
        value={m.id}
        display={m.name}
        change={change}
      >
        <MetricOptions list={list} />
      </Picker>
      {measures.length > 1 && (
        <div className="sportMeasure">
          <Picker
            label={`${overlay ? "Comparison" : "Primary"} ${m.group === "Focus" ? "input method" : "activity measure"}`}
            value={selectedKey ?? selected.id}
            change={measure}
          >
            {measures.map(({ label, key }) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Picker>
        </div>
      )}
      {remove && (
        <button
          className="icon"
          type="button"
          aria-label="Remove overlay"
          onClick={remove}
        >
          <X />
        </button>
      )}
    </div>
  );
}
function Stats({
  m,
  dates,
  color,
  latest,
  stats,
  comparing,
}: {
  m: Metric;
  dates: string[];
  color: string;
  stats: ReturnType<typeof summary>;
  comparing: boolean;
  latest?: { label: string; value?: number };
}) {
  const { n, avg, min, max } = stats;
  const logged = dates.filter((day) => m.values[day] === 1).length;
  const totals = m.total && trainingTotal(m, dates);
  const values = totals
    ? [
        ["Range total", format(m, totals.value)],
        latest
          ? [latest.label, format(m, latest.value)]
          : ["Daily avg", format(m, totals.value == null ? undefined : avg)],
        ["Daily high", format(m, totals.value == null ? undefined : max)],
      ]
    : m.id === "clarity"
      ? clarityCounts(m, dates)
      : m.id === "workoutDays"
        ? [
            ["Logged", logged],
            ["No log", n - logged],
            ["Unknown", dates.length - n],
          ]
        : [
            ["Average", format(m, avg)],
            ["Lowest", format(m, min)],
            ["Highest", format(m, max)],
          ];
  return (
    <section className="stats" aria-label={m.name}>
      {comparing && (
        <div className="row">
          <h3>
            <span className="dot" style={{ background: color }} />
            {m.name}
          </h3>
          <small>
            {n} of {dates.length} days
          </small>
        </div>
      )}
      <div className="statValues">
        {values.map(([key, val]) => (
          <div key={key}>
            <small>{key}</small>
            <strong>{val}</strong>
          </div>
        ))}
      </div>
      {totals && totals.omitted > 0 && (
        <p className="missingMeasure">
          {missingMeasurement(m, totals.omitted)}. Only recorded values count.
        </p>
      )}
    </section>
  );
}
export function Trends({
  model,
  busy,
  sync,
  initial,
}: Controls & {
  initial?: TrendSelection;
}) {
  const { available, first, today } = model;
  const [a, setA] = useState(initial?.id ?? "sleep");
  const [b, setB] = useState(initial?.overlay ?? "");
  const [measures, setMeasures] = useState<Record<string, string>>({});
  const [interval, setIntervalChoice] = useState<"day" | "week" | "month">();
  const [showCount, setShowCount] = useState(60);
  const [selection, setRange] = useState(() => {
    const selected = initial?.date ?? today;
    if (initial?.from)
      return { period: "custom", from: initial.from, to: selected };
    const range = preset(initial?.period ?? "30", selected, first);
    return selected === today ? range : { ...range, period: "custom" };
  });
  const range =
    selection.period === "all" ? preset("all", today, first) : selection;
  const dates = days(range.from, range.to);
  const primary = available.find((m) => m.id === a) ?? available[0];
  if (!primary)
    return (
      <>
        <h1>Trends</h1>
        <Empty
          title="Explore your history"
          description="Connect a source in Settings to see trends."
        />
      </>
    );
  function selectionFor(m: Metric) {
    const list =
      m.group === "Focus"
        ? focusByInput(model, m, dates).map(({ input, metric }) => ({
            label: {
              touch: "Touch",
              mouse: "Mouse / trackpad",
              keyboard: "Keyboard",
            }[input],
            key: input,
            metric,
          }))
        : activityMeasures(
            m,
            model.data.sources.oura?.activities ?? [],
            model.data.settings.weight,
          ).map(({ label, metric }) => ({ label, key: metric.id, metric }));
    const selected = list.find(({ key }) => key === measures[m.id]) ?? list[0];
    return {
      m,
      measures: list,
      selected: selected?.metric ?? m,
      selectedKey: selected?.key,
      measure: (id: string) =>
        setMeasures((current) => ({ ...current, [m.id]: id })),
    };
  }
  const options = available.filter((m) => m.id !== primary.id);
  const secondary = options.find((m) => m.id === b);
  const left = selectionFor(primary);
  const right = secondary && selectionFor(secondary);
  const main = left.selected;
  const overlay = right?.selected;
  const other = overlay && secondColor(main, overlay);
  const mainStats = summary(main, dates);
  const startDate = prettyDate(
    range.from,
    range.from.slice(0, 4) === range.to.slice(0, 4) ? "short" : "long",
  );
  const hasTotal = main.total || overlay?.total;
  const mixed = !!overlay && !!main.total !== !!overlay.total;
  const intervalLabel = mixed ? "" : hasTotal ? " totals" : " averages";
  const chooseInterval = dates.length > 90 || (hasTotal && dates.length > 7);
  const scale = chooseInterval
    ? (interval ?? (dates.length > 548 ? "month" : "week"))
    : "day";
  const plot =
    scale === "day"
      ? undefined
      : groupTrend(dates, overlay ? [main, overlay] : [main], scale);
  const partialBars = plot?.series.some(
    (metric) =>
      metric.total &&
      plot.dates.some(
        (date) => plot.periods[date].partial && metric.values[date] > 0,
      ),
  );
  const workouts = main.id === "workoutDays" || overlay?.id === "workoutDays";
  function latestPeriod(index: number) {
    const from = plot?.dates.at(-1);
    if (!plot || !from) return;
    const label =
      range.to === today &&
      (scale === "week"
        ? new Date(from).getUTCDay() === 1
        : from.endsWith("-01"))
        ? scale === "week"
          ? "This week"
          : "This month"
        : from === range.to
          ? prettyDate(from)
          : `${prettyDate(from)} – ${prettyDate(range.to)}`;
    return { label, value: plot.series[index].values[from] };
  }
  function axisLabel(metric: Metric) {
    if (metric.id === "clarity") return plot ? "Avg · 1–3" : "Rating";
    if (metric.id === "workoutDays") return plot ? "% days" : "Logged";
    const unit =
      metric.unit === "min" || metric.unit === "clock"
        ? "hh:mm"
        : metric.unit || "Quantity";
    return mixed && plot ? (metric.total ? "Total · " : "Avg · ") + unit : unit;
  }
  return (
    <>
      <div className="pageTitle">
        <h1>Trends</h1>
        <RangeSelect
          range={range}
          change={(range) => {
            setRange(range);
            setIntervalChoice(undefined);
          }}
          first={first}
          end={today}
        />
      </div>
      <EarlierReadings
        model={model}
        busy={busy}
        sync={sync}
        from={range.period === "all" ? "2013-01-01" : range.from}
      />
      <section className="panel wideChart">
        <div className="metricControls">
          <MetricControl
            {...left}
            color={main.color}
            list={available}
            change={(id) => {
              if (id === b) setB(primary.id);
              setA(id);
            }}
          />
          {right && other ? (
            <>
              <button
                type="button"
                aria-label="Swap axes"
                className="icon swap"
                onClick={() => {
                  setA(right.m.id);
                  setB(primary.id);
                }}
              >
                <ArrowLeftRight />
              </button>
              <MetricControl
                {...right}
                overlay
                color={other}
                list={options}
                change={setB}
                remove={() => setB("")}
              />
            </>
          ) : options.length ? (
            <button
              className="addOverlay"
              type="button"
              aria-label="Overlay metric"
              onClick={() =>
                setB((options.find((m) => m.id === "hrv") ?? options[0]).id)
              }
            >
              <Plus />
              <span>
                Overlay<span> metric</span>
              </span>
            </button>
          ) : null}
        </div>
        <div className="pair">
          <Stats
            m={main}
            stats={mainStats}
            comparing={!!overlay}
            dates={dates}
            color={main.color}
            latest={latestPeriod(0)}
          />
          {overlay && other && (
            <Stats
              m={overlay}
              stats={summary(overlay, dates)}
              comparing
              dates={dates}
              color={other}
              latest={latestPeriod(1)}
            />
          )}
        </div>
        <div className={chooseInterval ? "axisTitle longRange" : "axisTitle"}>
          <span style={{ color: main.color }}>{axisLabel(main)}</span>
          <div className="plotDates">
            {startDate} – {prettyDate(range.to, "long")}
            {chooseInterval && (
              <Picker
                label="Chart interval"
                value={scale}
                change={(value) => {
                  if (value === "day" || value === "week" || value === "month")
                    setIntervalChoice(value);
                }}
              >
                <option value="day">Daily values</option>
                <option value="week">Weekly{intervalLabel}</option>
                {dates.length > 30 && (
                  <option value="month">Monthly{intervalLabel}</option>
                )}
              </Picker>
            )}
          </div>
          {overlay ? (
            <span style={{ color: other }}>{axisLabel(overlay)}</span>
          ) : (
            <span />
          )}
        </div>
        <Chart
          key={range.from + range.to + main.id + overlay?.id + scale}
          primary={plot?.series[0] ?? main}
          secondary={plot?.series[1] ?? overlay}
          dates={plot?.dates ?? dates}
          periods={plot?.periods}
        />
        {(overlay || workouts || partialBars) && (
          <div className="chartCaption">
            {overlay && "Each metric has its own scale. "}
            {workouts &&
              (plot
                ? "Workout days show the share of tracked days. "
                : "Bar · Workout logged. Dot · No log. ")}
            {partialBars && `Stripes mark a partial ${scale}.`}
          </div>
        )}
      </section>
      <details className="panel tablePanel">
        <summary>
          <span>Daily values</span>
          {!overlay && (
            <small>
              {mainStats.n} of {dates.length} days
            </small>
          )}
        </summary>
        <div className="chartNotes">
          {[main, overlay].map(
            (m) =>
              m?.note && (
                <p key={m.id}>
                  {overlay && <b>{m.name} · </b>}
                  {m.note}
                </p>
              ),
          )}
          <p>
            Gaps mark missing data. {scale === "week" && "Weeks start Monday. "}
            Only recorded readings count.
          </p>
        </div>
        <div className="scrollTable">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>{main.name}</th>
                {overlay && <th>{overlay.name}</th>}
              </tr>
            </thead>
            <tbody>
              {dates
                .slice(-showCount)
                .reverse()
                .map((day) => (
                  <tr key={day}>
                    <td>{prettyDate(day, "long")}</td>
                    {[main, overlay].map(
                      (m) =>
                        m && (
                          <td key={m.id}>
                            {formatDay(m, day)}
                            {!!m.omitted?.[day] && (
                              <small>
                                {missingMeasurement(m, m.omitted[day])}
                              </small>
                            )}
                          </td>
                        ),
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
          {dates.length > showCount && (
            <button
              type="button"
              className="link loadDates"
              onClick={() => setShowCount(showCount + 90)}
            >
              Show earlier days
            </button>
          )}
        </div>
      </details>
    </>
  );
}
