import { useMemo, useRef, useState } from "react";
import { ArrowUpRight, HeartPulse, Moon, Info } from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import { format, compare, trainingPatterns } from "../lib/metrics";
import { bedtimeLookback, clarityBedtimes } from "../lib/brief-pattern";
import { discoveries } from "../lib/discoveries";
import { mergeRing } from "../lib/ring";
import type { useDiscoveryHistory } from "./live";
import { Discoveries } from "./discoveries";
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

export function Insights({
  selection,
  history,
  ...controls
}: Controls & {
  selection?: string;
  history: ReturnType<typeof useDiscoveryHistory>;
}) {
  const { data, metrics, today, exposures, sessions } = controls.model;
  const results = useMemo(
    () =>
      discoveries(
        history.ring ? mergeRing(data.ring, history.ring) : data.ring,
        today,
        sessions,
      ),
    [history.ring, data.ring, today, sessions],
  );
  const available = results.length > 0;
  const comparing = selection === "compare";
  const canCompare =
    exposures.length > 0 ||
    (Object.keys(metrics.mood.values).length > 0 &&
      Object.keys(metrics.sleep.values).length > 0) ||
    !!bedtimeLookback(data.journal, shift(today, -90), shift(today, -1));
  const opening = controls.busy === "oura" && !data.sources.oura?.from;
  const loading = opening || history.loading;
  const showDiscoveries = !comparing && (available || loading);
  const waitingForSelection =
    !!selection && !results.some((p) => p.id === selection);
  const showModes = comparing || (canCompare && showDiscoveries);
  return (
    <>
      {(showModes || showDiscoveries) && (
        <div className="pageTitle insightTitle">
          <h1>Insights</h1>
          {showModes && (
            <div className="insightMode">
              <a
                href="#insights"
                aria-current={!comparing ? "page" : undefined}
              >
                Discoveries
              </a>
              <a
                href="#insights/compare"
                aria-current={comparing ? "page" : undefined}
              >
                Compare
              </a>
            </div>
          )}
        </div>
      )}
      {!comparing && (loading || history.failed) && (
        <div className="missingDay" role="status">
          {loading ? (
            opening ? (
              "Loading Oura readings…"
            ) : (
              "Loading earlier readings…"
            )
          ) : (
            <>
              Earlier readings unavailable.
              <button type="button" className="link" onClick={history.retry}>
                Retry
              </button>
            </>
          )}
        </div>
      )}
      {showDiscoveries ? (
        available &&
        !(waitingForSelection && loading) && (
          <Discoveries
            results={results}
            selection={selection}
            weight={data.settings.weight}
          />
        )
      ) : (
        <Comparisons {...controls} withTitle={!showModes} />
      )}
    </>
  );
}

function Comparisons({
  model,
  busy,
  sync,
  trend,
  withTitle,
}: Controls & { withTitle: boolean }) {
  const { today, metrics, exposures } = model;
  const comparisonPanel = useRef<HTMLElement>(null);
  const first = model.first;
  const end = shift(today, -1);
  const [selection, setRange] = useState(() => preset("90", end, first));
  const range =
    selection.period === "all" ? preset("all", end, first) : selection;
  const [choice, setChoice] = useState<{ subject: string; target: string }>();
  const [useGoal, setUseGoal] = useState(true);
  const dates = days(range.from, range.to);
  const patterns = trainingPatterns(model, dates);
  const outcomes = [...morning, ...daytime, "clarity"]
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
  const { from, to } = range;
  const bedtime = useMemo(
    () =>
      clarityBedtimes(model.data.journal ?? {}, metrics.bedtime.values, {
        from,
        to,
      }),
    [model.data.journal, metrics.bedtime.values, from, to],
  );
  const header = (
    <>
      <div className="pageTitle">
        {withTitle ? <h1>Insights</h1> : <h2>Compare days</h2>}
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
        from={
          range.period === "all"
            ? "2013-01-01"
            : (bedtimeLookback(model.data.journal, range.from, range.to) ??
              range.from)
        }
      />
      {bedtime && (
        <section
          className="panel moodPatterns"
          aria-label="Clarity and bedtime"
        >
          <div className="row">
            <h2>Clarity &amp; bedtime</h2>
            <button
              type="button"
              className="link"
              onClick={() =>
                trend("clarity", range.to, {
                  overlay: "bedtime",
                  from: range.from,
                })
              }
            >
              Trends <ArrowUpRight />
            </button>
          </div>
          <p>{bedtime.summary}</p>
          <details className="moreDetails">
            <summary>How this is compared</summary>
            <p>{bedtime.method} This can’t establish cause.</p>
          </details>
        </section>
      )}
      {hasMoodComparison && <MoodInsights model={model} dates={dates} />}
    </>
  );
  if ((!exposure || !outcome) && (hasMoodComparison || bedtime)) return header;
  if (!exposure || !outcome)
    return (
      <>
        {withTitle && <h1>Insights</h1>}
        <Empty
          title={
            !exposure && outcome && model.data.sources.oura
              ? "No clear patterns yet"
              : "Compare activity and recovery"
          }
          description={
            !outcome && model.data.sources.oura
              ? "No Oura readings yet. Sync your ring, then refresh."
              : !outcome
                ? exposure
                  ? "Connect Oura to compare sleep and HRV with your existing " +
                    (exposure.group === "HabitKit" ? "habit log." : "workouts.")
                  : "Connect Oura and add Hevy or HabitKit to compare days."
                : "Patterns appear as more nights are recorded. Add Hevy or HabitKit to compare days."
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
    (h) => `habit:${h.id}` === exposure.id,
  );
  const hasGoal =
    selectedHabit?.targets?.some((g) => g.amount !== 1) &&
    !selectedHabit.inverse;
  const goal = hasGoal && useGoal ? selectedHabit : undefined;
  const clarity = outcome.id === "clarity";
  const lag = morning.includes(outcome.id) || clarity ? 1 : 0;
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
    ? [exposure.name, `No ${exposure.name.toLowerCase()} logged`]
    : split
      ? ["Lower body", "Upper body"]
      : meditation
        ? ["Session logged", "No session logged"]
        : workout
          ? ["Workout logged", "No workout logged"]
          : goal
            ? ["Target met", "Below target"]
            : ["Positive entry", "No positive entry"];
  const timing = clarity ? "Next day" : lag ? "Next morning" : "Same day";
  const rows = (clarity ? [] : lag ? morning : daytime).filter(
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
              {Object.entries({
                "Following morning": morning,
                "Same day": daytime,
                "Following day": ["clarity"],
              }).map(([label, group]) => {
                const options = outcomes.filter((m) => group.includes(m.id));
                if (!options.length) return null;
                return (
                  <optgroup label={label} key={label}>
                    {options.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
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
                        width: `${w}%`,
                        marginLeft: signed
                          ? `${50 - ((avg ?? 0) < 0 ? w : 0)}%`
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
            {clarity && outcome.note && <p>{outcome.note}</p>}
            <p>Timing, illness or travel may affect both groups.</p>
            <p>
              {prettyDate(range.from, "long")} – {prettyDate(range.to, "long")}{" "}
              covers the activity dates.{" "}
              {clarity
                ? "We use the next day’s clarity rating. Skipped days stay blank."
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
            Other {lag ? "next-morning" : "same-day"} outcomes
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
