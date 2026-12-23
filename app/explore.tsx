import { useState } from "react";
import {
  ArrowLeftRight,
  ArrowUpRight,
  HeartPulse,
  Moon,
  Info,
  Plus,
  X,
} from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import {
  format,
  summary,
  compare,
  trainingPatterns,
  groupTrend,
  type Metric,
  focusKeys,
  focusPattern,
  type Model,
} from "../lib/metrics";
import { Chart, secondColor } from "./chart";
import { WorkInsights } from "./work-insights";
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
  const logged = dates.filter((day) => m.values[day] === 1).length;
  const values =
    m.id === "workoutDays"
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
        {values.map(([key, val]) => (
          <div key={key}>
            <small>{key}</small>
            <strong>{val}</strong>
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
  const workouts = main.id === "workoutDays" || overlay?.id === "workoutDays";
  function axisLabel(metric: Metric) {
    if (metric.id === "workoutDays") return plot ? "% days" : "Logged";
    return metric.unit === "min" || metric.unit === "clock"
      ? "hh:mm"
      : metric.unit || "Quantity";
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
          <span style={{ color: main.color }}>{axisLabel(main)}</span>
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
            <span style={{ color: other }}>{axisLabel(overlay)}</span>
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
          {workouts &&
            (plot
              ? "Workout days show the share of observed days with a workout. "
              : "A workout bar means logged. A dot marks an observed day with no log. ")}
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

function FocusInsights({ model, dates }: { model: Model; dates: string[] }) {
  const [measure, setMeasure] = useState("slowRate");
  const [factor, setFactor] = useState("sleep");
  const measures = [
    "slowRate",
    "reaction",
    "matches",
    "digitSpan",
    "recallAccuracy",
  ].filter((id) => Object.keys(model.metrics[id].values).length);
  const predictors = ["sleep", "hrv", "readiness", "alertness"]
    .map((key) => model.metrics[key])
    .filter((m) => Object.keys(m.values).length);
  const predictor = predictors.find((m) => m.id === factor) ?? predictors[0];
  if (!predictor || !Object.keys(model.data.focus ?? {}).length) return null;
  const outcome =
    model.metrics[measures.includes(measure) ? measure : measures[0]];
  const {
    yes,
    no,
    total,
    threshold,
    input,
    missing,
    unknown,
    difference,
    sensitive,
  } = focusPattern(model, dates, predictor, outcome);
  const enough = Math.min(yes.n, no.n) >= 5 && difference != null;
  const label =
    predictor.id === "sleep"
      ? "after longer sleep"
      : predictor.id === "alertness"
        ? "when you felt more alert"
        : predictor.id === "hrv"
          ? "on higher HRV days"
          : "on higher readiness days";
  function differenceText(diff: number) {
    if (Math.abs(diff) < 1e-8) return "No difference";
    const amount = format(outcome, Math.abs(diff), false, true);
    if (outcome.id === "reaction")
      return `${amount} ms ${diff < 0 ? "faster" : "slower"}`;
    if (outcome.id === "matches")
      return `${amount} ${diff < 0 ? "fewer" : "more"} correct`;
    if (outcome.id === "digitSpan")
      return `${amount} ${amount === "1" ? "digit" : "digits"} ${diff < 0 ? "shorter" : "longer"}`;
    return `${amount} pp ${diff < 0 ? "lower" : "higher"}`;
  }
  return (
    <section className="panel focusInsights">
      <div className="focusHeading">
        <h2>Focus &amp; recovery</h2>
        <div className="focusFilters">
          <Picker label="Focus result" value={outcome.id} change={setMeasure}>
            {measures.map((id) => (
              <option key={id} value={id}>
                {model.metrics[id].name}
              </option>
            ))}
          </Picker>
          <span>by</span>
          <Picker label="Focus factor" value={predictor.id} change={setFactor}>
            {predictors.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Picker>
        </div>
      </div>
      {enough ? (
        <>
          <div className="focusDifference">
            <strong>{differenceText(difference)}</strong>
            <span>{label}</span>
          </div>
          <p>
            {format(outcome, yes.avg)} across {yes.n} days at or above your
            median of {format(predictor, threshold)}, versus{" "}
            {format(outcome, no.avg)} across {no.n} days below it.
            {outcome.unit === "%" &&
              " The difference is in percentage points (pp)."}
            {outcome.id === "recallAccuracy" &&
              " Check digit span too. The sequences adapt to your answers."}
          </p>
          {sensitive && (
            <small className="sensitivity">
              One day can erase or reverse this difference.
            </small>
          )}
        </>
      ) : (
        <>
          <p>
            <b>
              {total} paired {total === 1 ? "check" : "checks"}.
            </b>{" "}
            {total < 10
              ? "Keep checking around the same time each day."
              : "Try another factor or a wider date range."}{" "}
            Comparisons need five days on each side of your usual level.
          </p>
          {total > 0 && (
            <small>
              At or above your median · {yes.n} {yes.n === 1 ? "day" : "days"}{" "}
              &nbsp; Below · {no.n} {no.n === 1 ? "day" : "days"}
            </small>
          )}
        </>
      )}
      <details className="focusMore">
        <summary>How focus is compared</summary>
        <p>
          For each selected date, we use the next day’s check and the Oura
          readings for that same morning. Felt alertness is your rating before
          the test.
        </p>
        <p>
          Only checks using the latest input method
          {input ? " (" + input + ")" : ""} in this range count. {unknown}{" "}
          excluded for another input and {missing} missing a reading. The median
          is the middle value across paired checks. Practice, device and time of
          day can affect results. These differences cannot show what caused a
          change.
        </p>
      </details>
    </section>
  );
}
const focusOutcomes = [...focusKeys, "workFocus"];
export function Insights({ model, busy, sync, trend }: Controls) {
  const { today, metrics, exposures } = model;
  // The filter selects activity dates. A check on the very first day
  // needs the preceding night included when the user chooses All.
  const first =
    model.data.focus?.[model.first] || model.data.workRatings?.[model.first]
      ? shift(model.first, -1)
      : model.first;
  const end = shift(today, -1);
  const [selection, setRange] = useState(() => preset("90", end, first));
  const range =
    selection.period === "all" ? preset("all", end, first) : selection;
  const [choice, setChoice] = useState<{ subject: string; target: string }>();
  const [useGoal, setUseGoal] = useState(true);
  const dates = days(range.from, range.to);
  const patterns = trainingPatterns(model, dates);
  const outcomes = [...morning, ...daytime, ...focusOutcomes]
    .map((id) => metrics[id])
    .filter((m) => Object.keys(m.values).length);
  const exposure =
    exposures.find((m) => m.id === choice?.subject) ??
    patterns[0]?.exposure ??
    exposures[0];
  const outcome =
    outcomes.find((m) => m.id === choice?.target) ??
    patterns[0]?.outcome ??
    outcomes[0];
  const header = (
    <>
      <div className="pageTitle">
        <h1>Insights</h1>
        <RangeSelect
          range={range}
          change={(next) => {
            // Keep the selected comparison stable even when a smaller date
            // range no longer has enough data for its highlight.
            if (exposure && outcome)
              setChoice({ subject: exposure.id, target: outcome.id });
            setRange(next);
          }}
          first={first}
          end={end}
        />
      </div>
      <EarlierReadings
        model={model}
        busy={busy}
        sync={sync}
        from={range.period === "all" ? "2013-01-01" : range.from}
      />
      <WorkInsights model={model} dates={dates} trend={trend} />
      <FocusInsights model={model} dates={dates} />
    </>
  );
  if (!exposure && outcomes.some((m) => m.group === "Focus")) return header;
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
                    (exposure.group === "HabitKit" ? "habit log." : "workouts.")
                  : "Connect Oura for sleep, HRV and other daily readings. Add HabitKit or Hevy to compare days."
                : "Add a HabitKit backup or connect Hevy to compare habits and training with your Oura readings."
          }
        />
      </>
    );
  const combined = exposure.id === "workoutDays";
  const split = exposure.id === "strengthSplit";
  const workout =
    combined || exposure.id === "workouts" || exposure.id === "ringWorkouts";
  const meditation = exposure.id === "sessions";
  const selectedHabit = model.data.habits.find(
    (h) => "habit:" + h.id === exposure.id,
  );
  const hasGoal =
    selectedHabit?.targets?.some((g) => g.amount !== 1) &&
    !selectedHabit.inverse;
  const goal = hasGoal && useGoal ? selectedHabit : undefined;
  const focus = outcome.group === "Focus";
  const lag = morning.includes(outcome.id) || focus ? 1 : 0;
  const { yes, no, difference, total, unknown, missing, sensitive } = compare(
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
  const groups = split
    ? ["Lower body", "Upper body"]
    : meditation
      ? ["Session logged", "No session logged"]
      : workout
        ? ["Workout logged", "No workout logged"]
        : goal
          ? ["Target met", "Below target"]
          : ["Positive entry", "No positive entry"];
  const comparison = split
    ? "lower-body and upper-body training days"
    : meditation
      ? "days with a recorded session and days without one"
      : workout
        ? "days with a logged workout and days without one"
        : goal
          ? "days you met your target and days you fell short"
          : "days with a positive entry and days without one";
  const timing = focus ? "Next day" : lag ? "Next morning" : "Same day";
  const rows = (focus ? focusOutcomes : lag ? morning : daytime).filter(
    (key) => key !== outcome.id && outcomes.includes(metrics[key]),
  );
  return (
    <>
      {header}
      {!!patterns.length && (
        <section className="patterns" aria-label="Next-morning patterns">
          {patterns.map((p) => {
            const isSplit = p.exposure.id === "strengthSplit";
            const sleep = p.outcome.id === "sleep";
            const Icon = sleep ? Moon : HeartPulse;
            return (
              <button
                type="button"
                key={p.outcome.id}
                className="panel pattern"
                aria-pressed={
                  p.exposure.id === exposure.id && p.outcome.id === outcome.id
                }
                onClick={() => {
                  setChoice({ subject: p.exposure.id, target: p.outcome.id });
                }}
              >
                <Icon style={{ color: p.outcome.color }} />
                <span>
                  <b>
                    {sleep ? "Sleep" : "HRV"}{" "}
                    {isSplit
                      ? "after lower vs upper body"
                      : "after a workout vs no log"}
                  </b>
                  <small>
                    {p.yes.n} vs {p.no.n} days ·{" "}
                    {p.overlap === undefined
                      ? "Small sample"
                      : p.sensitive
                        ? "Sensitive to one day"
                        : p.overlap
                          ? "Middle 50% overlaps"
                          : "Middle 50% differs"}
                  </small>
                </span>
                <strong>{format(p.outcome, p.difference, true)}</strong>
              </button>
            );
          })}
        </section>
      )}
      <section className="panel compare">
        <div className="compareFilters">
          <div>
            <small>Compare days by</small>
            <Picker
              label="Activity or habit"
              value={exposure.id}
              change={(subject) => setChoice({ subject, target: outcome.id })}
            >
              <MetricOptions list={exposures} />
            </Picker>
          </div>
          <div>
            <small>Measure</small>
            <Picker
              label="Health outcome"
              value={outcome.id}
              change={(target) => setChoice({ subject: exposure.id, target })}
            >
              {[morning, daytime, focusOutcomes].map((group, i) => (
                <optgroup
                  label={
                    ["Following morning", "Same day", "Focus · following day"][
                      i
                    ]
                  }
                  key={i}
                >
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
                {focus && <small>{outcome.note}</small>}
                {sensitive && (
                  <small className="sensitivity">
                    Leaving out one day can erase or reverse this difference.
                  </small>
                )}
              </>
            ) : (
              <>
                <h2>Not enough overlap</h2>
                <p>
                  Both groups need a reading. Try a longer range or a different
                  comparison.
                </p>
              </>
            )}
          </div>
          <div className="bars">
            {[yes, no].map(({ n, avg, middle }, i) => {
              const w =
                avg != null ? (Math.abs(avg) / max) * (signed ? 50 : 100) : 0;
              return (
                <div key={i}>
                  <div className="row">
                    <span>
                      {groups[i]}{" "}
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
                  {middle && (
                    <small className="typical">
                      Middle 50% · {format(outcome, middle[0])} to{" "}
                      {format(outcome, middle[1])}
                    </small>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="sample">
          <span>{total} paired days</span>
          <span>
            {unknown}{" "}
            {split
              ? "other or unclassified"
              : combined
                ? "without coverage"
                : "outside tracking or skipped"}
          </span>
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
              {outcome.id === "workFocus"
                ? "Each activity date is matched to the next day’s work rating, even without a timed check."
                : focus
                  ? "Each activity date is matched to the next day’s focus check, regardless of test time or device."
                  : lag
                    ? "Each date is matched to the next Oura day, including sleep ending that morning."
                    : "Each date is matched to the same Oura day."}{" "}
              Today’s activities and missing readings are excluded.
            </p>
            <p>
              {split
                ? "Hevy exercises identify lower-body or upper-body days. For example, squats count toward lower body and bench presses toward upper body. We pool all sessions on a date and skip mixed days, warm-ups and days without a recognized lift."
                : combined
                  ? "A workout in Hevy, Oura or an explicit Workout or Exercise entry in HabitKit counts once per date. Days without a log need a recorded zero in that habit, or Oura workout coverage with steps and less than 12 hours off your finger. Other days are unknown."
                  : exposure.id === "ringWorkouts" || meditation
                    ? "Oura logs are counted separately from Hevy. After the first recorded event, a completed day without a log counts only when Oura detected steps and reported less than 12 hours off your finger."
                    : workout
                      ? "From your first Hevy workout through the last fully synced day, days without a logged workout are the comparison group. Other exercise may be unrecorded."
                      : goal
                        ? "We use the daily target in effect on each date. A day below target may have a smaller amount or only other habits logged. Dates without any log and skipped dates are excluded."
                        : "Any quantity above zero counts as a positive entry, regardless of goals. Zero and days when only other habits were recorded count as no positive entry within the habit’s known dates. Skips and dates without any habit records are excluded."}{" "}
              A missing log does not prove inactivity.
            </p>
            <p>
              Differences subtract the second average from the first before
              rounding. The middle 50% shows how much readings vary. With three
              or more days in each group, we also check whether leaving out a
              single date could change the direction of the difference. Fewer
              than five days in either group triggers a small sample flag. No
              statistical significance test is performed.
            </p>
            <p>
              The highlights check sleep and HRV the next morning. They require
              at least three paired days per group and use the selected date
              range. They compare lower with upper body or workout days with
              days without a log.
            </p>
          </details>
        </div>
      </div>
      {!!rows.length && (
        <section className="panel breakdown">
          <h2>
            Other {focus ? "next-day focus" : lag ? "next-morning" : "same-day"}{" "}
            outcomes
          </h2>
          <div className="scrollTable">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>{split ? "Lower" : goal ? "Met" : "With"}</th>
                  <th>{split ? "Upper" : goal ? "Below" : "Without"}</th>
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
                            setChoice({ subject: exposure.id, target: key });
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
