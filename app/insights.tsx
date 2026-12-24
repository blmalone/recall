import { useRef, useState } from "react";
import { ArrowUpRight, HeartPulse, Moon, Info } from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import {
  format,
  compare,
  trainingPatterns,
  focusKeys,
  focusPattern,
  type Model,
} from "../lib/metrics";
import { WorkInsights } from "./work-insights";
import { MoodInsights } from "./mood-insights";
import {
  EarlierReadings,
  Empty,
  RangeSelect,
  Picker,
  MetricOptions,
  preset,
} from "./shared";
import type { Controls } from "./client";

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
  if (!predictor || !measures.length) return null;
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
          <Picker
            label="Focus result"
            display={outcome.name}
            value={outcome.id}
            change={setMeasure}
          >
            {measures.map((id) => (
              <option key={id} value={id}>
                {model.metrics[id].name}
              </option>
            ))}
          </Picker>
          <span>by</span>
          <Picker
            label="Focus factor"
            display={predictor.name}
            value={predictor.id}
            change={setFactor}
          >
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
          <div className="focusGroups">
            {[yes, no].map((group, i) => (
              <div key={i}>
                <span>
                  {i ? "Under " : ""}
                  {format(predictor, threshold)}
                  {!i && " or more"} <small>· {group.n} days</small>
                </span>
                <b>{format(outcome, group.avg)}</b>
              </div>
            ))}
          </div>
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
            Need 5 days per group.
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
          Tests are grouped by that morning’s Oura readings or alertness at test
          time.
          {outcome.unit === "%" &&
            " Differences are in percentage points (pp)."}
          {outcome.id === "recallAccuracy" &&
            " Sequences adapt to your answers. Check digit span too."}
        </p>
        <p>
          Only the latest input method
          {input ? " (" + input + ")" : ""} counts. Excluded · {unknown} other
          inputs, {missing} missing readings. The median is the middle paired
          value. Practice, device and timing may affect results. This can’t
          establish cause.
        </p>
      </details>
    </section>
  );
}
const focusOutcomes = [...focusKeys, "workFocus"];
export function Insights({ model, busy, sync, trend }: Controls) {
  const { today, metrics, exposures } = model;
  const comparisonPanel = useRef<HTMLElement>(null);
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
  const hasMoodComparison =
    Object.keys(metrics.mood.values).length > 0 &&
    (Object.keys(metrics.sleep.values).length > 0 || !!metrics.workoutDays);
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
      {hasMoodComparison && <MoodInsights model={model} dates={dates} />}
      <div className="focusComparisons">
        <WorkInsights model={model} dates={dates} trend={trend} />
        <FocusInsights model={model} dates={dates} />
      </div>
    </>
  );
  if (
    (!exposure || !outcome) &&
    (hasMoodComparison || outcomes.some((m) => m.group === "Focus"))
  )
    return header;
  if (!exposure || !outcome)
    return (
      <>
        <h1>Insights</h1>
        <Empty
          title="Compare activity and recovery"
          description={
            !outcome && model.data.sources.oura
              ? "No Oura readings yet. Sync your ring, then refresh."
              : !outcome
                ? exposure
                  ? "Connect Oura to compare sleep and HRV with your existing " +
                    (exposure.group === "HabitKit" ? "habit log." : "workouts.")
                  : "Connect Oura and add Hevy or HabitKit to compare days."
                : "Add Hevy or HabitKit to compare with Oura."
          }
        />
      </>
    );
  const combined = exposure.id === "workoutDays";
  const split = exposure.id === "strengthSplit";
  const activity = exposure.id.startsWith("activity:");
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
  const groups = activity
    ? [exposure.name, "No " + exposure.name.toLowerCase() + " logged"]
    : split
      ? ["Lower body", "Upper body"]
      : meditation
        ? ["Session logged", "No session logged"]
        : workout
          ? ["Workout logged", "No workout logged"]
          : goal
            ? ["Target met", "Below target"]
            : ["Positive entry", "No positive entry"];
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
      <section
        className="panel compare"
        ref={comparisonPanel}
        tabIndex={-1}
        aria-label="Compare days"
      >
        <div className="compareFilters">
          <div>
            <small>Compare days by</small>
            <Picker
              label="Activity or habit"
              display={exposure.name}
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
              display={outcome.name}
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
            <small className="eyebrow">{timing} · Average difference</small>
            {valid ? (
              <>
                <div className="diff">{format(outcome, difference, true)}</div>
                {sensitive && (
                  <small className="sensitivity">
                    One day could reverse this difference.
                  </small>
                )}
              </>
            ) : (
              <>
                <h2>Not enough overlap</h2>
                <p>
                  Missing readings in one or both groups. Try a longer range.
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
          {unknown > 0 && (
            <span>
              {unknown}{" "}
              {split
                ? "other or unclassified"
                : combined
                  ? "without coverage"
                  : "outside tracking or skipped"}
            </span>
          )}
          {missing > 0 && (
            <span>
              {missing} missing {missing === 1 ? "outcome" : "outcomes"}
            </span>
          )}
        </div>
      </section>
      <div className="caveat">
        <Info />
        <div>
          <b>
            {low && valid ? "Small sample. " : ""}This comparison can’t
            establish cause.
          </b>
          <details>
            <summary>How days are counted</summary>
            {focus && outcome.note && <p>{outcome.note}</p>}
            <p>Timing, illness or travel may affect both groups.</p>
            <p>
              {prettyDate(range.from, "long")} – {prettyDate(range.to, "long")}{" "}
              covers the activity dates.{" "}
              {outcome.id === "workFocus"
                ? "We use the next day’s work rating, with or without a test."
                : focus
                  ? "We use the next day’s focus test, at any time, on any device."
                  : lag
                    ? "We use the next day’s Oura readings, including sleep ending that morning."
                    : "Each date is matched to the same Oura day."}{" "}
              Today’s activities and missing readings are excluded.
            </p>
            <p>
              {activity
                ? "Oura activities only. After the first log, comparison days need steps, under 12 hours off your finger and complete workout details. Other activities may still be logged."
                : split
                  ? "Hevy lifts define upper and lower body days. We combine sessions and skip mixed days, warm-ups and days without a recognized lift."
                  : combined
                    ? "Hevy, Oura and HabitKit (Workout or Exercise) count once per day. For days without a workout entry, we need a recorded zero or Oura coverage with steps and less than 12 hours off your finger."
                    : exposure.id === "ringWorkouts" || meditation
                      ? "Oura only. Days without a log count after the first entry and require steps and less than 12 hours off your finger."
                      : workout
                        ? "We count days with and without Hevy logs from your first workout through the last full sync."
                        : goal
                          ? "We use each day’s target. Logging only other habits counts as below target. Skips and days without logs are excluded."
                          : "Any amount above zero counts. Within the habit’s dates, zero and logging only other habits count as no entry. Skips and days without logs are excluded."}{" "}
              A missing log does not prove inactivity.
            </p>
            <p>
              Differences use unrounded averages. The middle 50% shows
              variation. With 3+ days per group, we check whether one date could
              reverse the result. Fewer than 5 in either group counts as a small
              sample. No significance test.
            </p>
            <p>
              Sleep and HRV highlights need 3 paired days per group. We compare
              upper and lower body days, or days with and without a logged
              workout.
            </p>
          </details>
        </div>
      </div>
      {!!rows.length && (
        <details className="panel breakdown">
          <summary>
            Other {focus ? "next-day focus" : lag ? "next-morning" : "same-day"}{" "}
            outcomes
            <small>{rows.length}</small>
          </summary>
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
                            const panel = comparisonPanel.current;
                            panel?.focus({ preventScroll: true });
                            panel?.scrollIntoView({
                              block: "start",
                              behavior: matchMedia(
                                "(prefers-reduced-motion: reduce)",
                              ).matches
                                ? "instant"
                                : "smooth",
                            });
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
        </details>
      )}
    </>
  );
}
