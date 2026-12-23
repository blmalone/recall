import { useState } from "react";
import { ArrowLeftRight, ArrowUpRight, Info, Plus, X } from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import {
  format,
  summary,
  compare,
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
import type { Controls } from "./client";

function MetricControl({
  m,
  color,
  list,
  change,
  overlay,
  remove,
}: {
  m: Metric;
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
        change={change}
      >
        <MetricOptions list={list} />
      </Picker>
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
}: {
  m: Metric;
  dates: string[];
  color: string;
}) {
  const { n, avg, min, max } = summary(m, dates);
  return (
    <section className="panel stats">
      <div className="row">
        <h3>
          <span className="dot" style={{ background: color }} />
          {m.name}
        </h3>
        <small>
          {n} of {dates.length} days
        </small>
      </div>
      <div className="statValues">
        {[
          ["Average", avg],
          ["Lowest", min],
          ["Highest", max],
        ].map(([key, val]) => (
          <div key={key}>
            <small>{key}</small>
            <strong>{format(m, val as number)}</strong>
          </div>
        ))}
      </div>
      {m.note && <p>{m.note}</p>}
    </section>
  );
}
export function Trends({
  model,
  busy,
  sync,
  initial,
}: Controls & {
  initial?: { id: string; date: string };
}) {
  const { available, first, today } = model;
  const [a, setA] = useState(initial?.id ?? "sleep");
  const [b, setB] = useState("");
  const [interval, setIntervalChoice] = useState<"day" | "week" | "month">();
  const [showCount, setShowCount] = useState(60);
  const [selection, setRange] = useState(() => {
    const selected = initial?.date ?? today;
    const range = preset("30", selected, first);
    return selected === today ? range : { ...range, period: "custom" };
  });
  const range =
    selection.period === "all" ? preset("all", today, first) : selection;
  const dates = days(range.from, range.to);
  const main = available.find((m) => m.id === a) ?? available[0];
  if (!main)
    return (
      <>
        <h1>Trends</h1>
        <Empty
          title="Explore your history"
          description="Connect Oura or Hevy, or upload a HabitKit export to chart your first metric."
        />
      </>
    );
  const options = available.filter((m) => m.id !== main.id);
  const overlay = options.find((m) => m.id === b);
  const other = overlay && secondColor(main, overlay);
  const longRange = dates.length > 90;
  const scale = longRange
    ? (interval ?? (dates.length > 548 ? "month" : "week"))
    : "day";
  const plot =
    scale === "day"
      ? undefined
      : groupTrend(dates, overlay ? [main, overlay] : [main], scale);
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
            m={main}
            color={main.color}
            list={available}
            change={(id) => {
              if (id === b) setB(main.id);
              setA(id);
            }}
          />
          {overlay && other ? (
            <>
              <button
                type="button"
                aria-label="Swap axes"
                className="icon swap"
                onClick={() => {
                  setA(overlay.id);
                  setB(main.id);
                }}
              >
                <ArrowLeftRight />
              </button>
              <MetricControl
                m={overlay}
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
              onClick={() =>
                setB((options.find((m) => m.id === "hrv") ?? options[0]).id)
              }
            >
              <Plus />
              Overlay metric
            </button>
          ) : null}
        </div>
        <div className={longRange ? "axisTitle longRange" : "axisTitle"}>
          <span style={{ color: main.color }}>
            {main.unit === "min" || main.unit === "clock"
              ? "hh:mm"
              : main.unit || "Quantity"}
          </span>
          <div className="plotDates">
            {prettyDate(range.from, "long")} – {prettyDate(range.to, "long")}
            {longRange && (
              <Picker
                label="Chart interval"
                value={scale}
                change={(value) => {
                  if (value === "day" || value === "week" || value === "month")
                    setIntervalChoice(value);
                }}
              >
                <option value="day">Daily values</option>
                <option value="week">Weekly averages</option>
                <option value="month">Monthly averages</option>
              </Picker>
            )}
          </div>
          {overlay ? (
            <span style={{ color: other }}>
              {overlay.unit === "min" || overlay.unit === "clock"
                ? "hh:mm"
                : overlay.unit || "Quantity"}
            </span>
          ) : (
            <span />
          )}
        </div>
        <Chart
          key={range.from + range.to + main.id + b + scale}
          primary={plot?.series[0] ?? main}
          secondary={plot?.series[1] ?? overlay}
          dates={plot?.dates ?? dates}
          periods={plot?.periods}
        />
        <div className="chartCaption">
          {overlay ? "Each line or bar uses its own scale. " : ""}
          {plot
            ? "Averages use recorded days only. Touch or hover for day counts."
            : "Gaps indicate missing data. Touch or hover for daily values."}
        </div>
      </section>
      <div className="pair">
        <Stats m={main} dates={dates} color={main.color} />
        {overlay && other && <Stats m={overlay} dates={dates} color={other} />}
      </div>
      <details className="panel tablePanel">
        <summary>Daily values</summary>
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
                    <td>{format(main, main.values[day])}</td>
                    {overlay && <td>{format(overlay, overlay.values[day])}</td>}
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

const morning = [
  "sleep",
  "hrv",
  "rhr",
  "readiness",
  "sleepScore",
  "deep",
  "rem",
  "efficiency",
  "latency",
  "meanHeart",
  "temperature",
  "respiration",
  "oxygen",
  "breathingDisturbance",
  "timeInBed",
  "awake",
  "light",
  "restless",
  "sleepRecovery",
  "recoveryIndex",
];
const daytime = [
  "stress",
  "restored",
  "activity",
  "steps",
  "activeMinutes",
  "sedentary",
  "activeCalories",
  "awakeHeart",
  "dayRecovery",
  "highMinutes",
  "mediumMinutes",
];
export function Insights({ model, busy, sync }: Controls) {
  const { first, today, metrics } = model;
  const end = shift(today, -1);
  const [selection, setRange] = useState(() => preset("90", end, first));
  const range =
    selection.period === "all" ? preset("all", end, first) : selection;
  const [subject, setSubject] = useState("workouts");
  const [useGoal, setUseGoal] = useState(true);
  const [target, setTarget] = useState("sleep");
  const exposures = model.available.filter(
    (m) =>
      m.id.startsWith("habit:") ||
      ["workouts", "ringWorkouts", "sessions"].includes(m.id),
  );
  const outcomes = [...morning, ...daytime]
    .map((id) => metrics[id])
    .filter((m) => Object.keys(m.values).length);
  const exposure = exposures.find((m) => m.id === subject) ?? exposures[0];
  const outcome = outcomes.find((m) => m.id === target) ?? outcomes[0];
  if (!exposure || !outcome)
    return (
      <>
        <h1>Insights</h1>
        <Empty
          title="Compare what you do with how you recover"
          description={
            !outcome && model.data.sources.oura
              ? "No Oura outcomes to compare yet. Sync the ring in Oura, then refresh or load full history in Settings."
              : !outcome
                ? exposure
                  ? "Connect Oura to compare sleep and HRV with your existing " +
                    (exposure.group === "Hevy" ? "workouts." : "habit log.")
                  : "Connect Oura for sleep, HRV and other daily readings. Add HabitKit or Hevy to compare days."
                : "Add a HabitKit backup or connect Hevy to compare habits and training with your Oura readings."
          }
        />
      </>
    );
  const workout = exposure.id === "workouts" || exposure.id === "ringWorkouts";
  const meditation = exposure.id === "sessions";
  const selectedHabit = model.data.habits.find(
    (h) => "habit:" + h.id === exposure.id,
  );
  const hasGoal =
    selectedHabit?.targets?.some((g) => g.amount !== 1) &&
    !selectedHabit.inverse;
  const goal = hasGoal && useGoal ? selectedHabit : undefined;
  const lag = morning.includes(outcome.id) ? 1 : 0;
  const dates = days(range.from, range.to);
  const { yes, no, difference, total, unknown, missing } = compare(
    exposure,
    outcome,
    dates,
    lag,
    today,
    goal,
  );
  const max = Math.max(Math.abs(yes.avg ?? 0), Math.abs(no.avg ?? 0), 0.001);
  const valid = difference != null,
    low = Math.min(yes.n, no.n) < 5;
  const negative = (yes.avg ?? 0) < 0 || (no.avg ?? 0) < 0;
  const signed = outcome.unit === "°C" && negative;
  const comparison = meditation
    ? "days with a recorded session and days without one"
    : workout
      ? "days with a logged workout and days without one"
      : goal
        ? "days you met your target and days you fell short"
        : "days with a positive entry and days without one";
  const timing = lag ? "Next morning" : "Same day";
  const rows = (lag ? morning : daytime).filter(
    (key) => key !== outcome.id && outcomes.includes(metrics[key]),
  );
  return (
    <>
      <div className="pageTitle">
        <h1>Insights</h1>
        <RangeSelect range={range} change={setRange} first={first} end={end} />
      </div>
      <EarlierReadings
        model={model}
        busy={busy}
        sync={sync}
        from={range.period === "all" ? "2013-01-01" : range.from}
      />
      <section className="panel compare">
        <div className="compareFilters">
          <div>
            <small>Compare days by</small>
            <Picker
              label="Activity or habit"
              value={exposure.id}
              change={setSubject}
            >
              <MetricOptions list={exposures} />
            </Picker>
          </div>
          <div>
            <small>Measure</small>
            <Picker
              label="Health outcome"
              value={outcome.id}
              change={setTarget}
            >
              {[morning, daytime].map((group, i) => (
                <optgroup label={i ? "Same day" : "Following morning"} key={i}>
                  {outcomes
                    .filter((m) => group.includes(m.id))
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Picker>
          </div>
        </div>
        {hasGoal && (
          <label className="checkGoal">
            <input
              type="checkbox"
              checked={useGoal}
              onChange={(e) => setUseGoal(e.target.checked)}
            />
            Use the daily target from HabitKit
          </label>
        )}
        <div className="compareBody">
          <div>
            <small className="eyebrow">
              {timing} · {outcome.name}
            </small>
            {valid ? (
              <>
                <div className="diff">{format(outcome, difference, true)}</div>
                <p>Average difference between {comparison}.</p>
              </>
            ) : (
              <>
                <h2>Not enough overlap</h2>
                <p>
                  Both groups need a reading. Try a longer range or a different
                  habit.
                </p>
              </>
            )}
          </div>
          <div className="bars">
            {[yes, no].map(({ n, avg }, i) => {
              const w =
                avg != null ? (Math.abs(avg) / max) * (signed ? 50 : 100) : 0;
              return (
                <div key={i}>
                  <div className="row">
                    <span>
                      {meditation
                        ? i
                          ? "No session logged"
                          : "Session logged"
                        : workout
                          ? i
                            ? "No workout logged"
                            : "Workout logged"
                          : goal
                            ? i
                              ? "Below target"
                              : "Target met"
                            : i
                              ? "No positive entry"
                              : "Positive entry"}{" "}
                      <small>
                        · {n} {n === 1 ? "day" : "days"}
                      </small>
                    </span>
                    <b>{format(outcome, avg)}</b>
                  </div>
                  <div className={signed ? "bar signed" : "bar"}>
                    <span
                      style={{
                        width: w + "%",
                        marginLeft: signed
                          ? 50 - ((avg ?? 0) < 0 ? w : 0) + "%"
                          : "0",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="sample">
          <span>{total} paired days</span>
          <span>{unknown} outside tracking or skipped</span>
          <span>
            {missing} missing {missing === 1 ? "outcome" : "outcomes"}
          </span>
        </div>
      </section>
      <div className="caveat">
        <Info />
        <div>
          <b>
            {low && valid ? "Small sample. " : ""}This comparison shows
            association, not cause.
          </b>{" "}
          Other factors like timing, illness or travel can influence both
          groups.
          <details>
            <summary>How days are counted</summary>
            <p>
              {prettyDate(range.from, "long")} – {prettyDate(range.to, "long")}{" "}
              covers the activity dates.{" "}
              {lag
                ? "Each date is matched to the next Oura day, including sleep ending that morning."
                : "Each date is matched to the same Oura day."}{" "}
              Today’s activities and missing readings are excluded.
            </p>
            <p>
              {exposure.id === "ringWorkouts" || meditation
                ? "Oura logs are counted separately from Hevy. After the first recorded event, a completed day without a log counts only when Oura detected steps and reported less than 12 hours off your finger."
                : workout
                  ? "From your first Hevy workout through the last fully synced day, days without a logged workout are the comparison group. Other exercise may be unrecorded."
                  : goal
                    ? "We use the daily target in effect on each date. A day below target may have a smaller amount or only other habits logged. Dates without any log and skipped dates are excluded."
                    : "Any quantity above zero counts as a positive entry, regardless of goals. Zero and days when only other habits were recorded count as no positive entry within the habit’s known dates. Skips and dates without any habit records are excluded."}{" "}
              A missing log does not prove inactivity.
            </p>
            <p>
              Differences use unrounded averages. Fewer than five days in either
              group triggers a small sample flag. No statistical significance
              test is performed.
            </p>
          </details>
        </div>
      </div>
      {!!rows.length && (
        <section className="panel breakdown">
          <h2>Other {lag ? "next-morning" : "same-day"} outcomes</h2>
          <div className="scrollTable">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>With</th>
                  <th>Without</th>
                  <th>Difference</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((key) => {
                  const m = metrics[key],
                    r = compare(exposure, m, dates, lag, today, goal);
                  return (
                    <tr key={key}>
                      <td>
                        <button
                          type="button"
                          onClick={() => {
                            setTarget(key);
                            window.scrollTo({ top: 0 });
                          }}
                        >
                          {m.name}
                          <ArrowUpRight />
                        </button>
                      </td>
                      {[r.yes, r.no].map((g, i) => (
                        <td key={i}>
                          {format(m, g.avg)}
                          <small>n = {g.n}</small>
                        </td>
                      ))}
                      <td>{format(m, r.difference, true)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
