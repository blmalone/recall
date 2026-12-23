import { ArrowUpRight } from "lucide-react";
import { format, type Metric } from "../lib/metrics";
import { workPatterns } from "../lib/work-focus";
import type { Controls } from "./client";

type Patterns = ReturnType<typeof workPatterns>;
type Comparison = Patterns["rows"][number];
const enough = (row: Comparison) => Math.min(row.yes.n, row.no.n) >= 5;

function TestResult({
  test,
  rows,
}: {
  test: NonNullable<Patterns["test"]>;
  rows: Comparison[];
}) {
  const { n, ordinary, ranked } = test;
  const [best, second] = ranked;
  const usual = ordinary.toFixed(1);
  const closest = best.error.toFixed(1);
  if (Number(closest) >= Number(usual))
    return (
      <p>
        Across {n} later days, your usual rating was off by {usual} points on
        average. No measurement gave a closer estimate.
      </p>
    );
  if (second?.error.toFixed(1) === closest)
    return (
      <p>
        Several measurements tied. Across {n} later days, their average error
        was {closest} points, compared with {usual} using your usual rating.
      </p>
    );
  const row = rows.find((r) => r.id === best.id);
  const gap = row?.difference;
  const showGap =
    row && enough(row) && !row.sensitive && gap != null && Math.abs(gap) >= 0.1;
  return (
    <p>
      {showGap ? (
        <>
          You rated your focus{" "}
          <b>
            {Math.abs(gap).toFixed(1)} points {gap > 0 ? "higher" : "lower"}
          </b>{" "}
          on days with {row.label[0].toLowerCase() + row.label.slice(1)}.
        </>
      ) : (
        <>
          <b>{best.name}</b> helped estimate your work rating.
        </>
      )}{" "}
      Across {n} later days, estimates using this measure were off by {closest}{" "}
      points on average, compared with {usual} using your past ratings alone.
    </p>
  );
}

function SignalRow({
  row,
  test,
  rating,
}: {
  row: Comparison;
  test: Patterns["test"];
  rating: Metric;
}) {
  const {
    metric,
    threshold,
    lower,
    yes,
    no,
    difference,
    total,
    sensitive,
    id,
  } = row;
  const workout = id === "workoutDays";
  const error = test?.ranked.find((item) => item.id === id)?.error;
  return (
    <li>
      <div className="row">
        <b>
          {row.label}
          {row.input && <small>{row.input}</small>}
        </b>
        {enough(row) && (
          <strong>
            {difference == null || Math.abs(difference) < 1e-8
              ? "No gap"
              : Math.abs(difference) < 0.1
                ? "<0.1 pts"
                : format(rating, difference, true)}
          </strong>
        )}
      </div>
      {enough(row) ? (
        <>
          <small>
            {yes.avg?.toFixed(1)}/5 on {yes.n} days{" "}
            {workout
              ? "after a workout"
              : "at or " +
                (lower ? "below " : "above ") +
                format(metric, threshold)}{" "}
            vs {no.avg?.toFixed(1)}/5 on {no.n} other days.
          </small>
          {sensitive && (
            <small className="sensitivity">
              One day could erase or reverse this gap.
            </small>
          )}
        </>
      ) : (
        <small>
          {total} paired {total === 1 ? "day" : "days"} · {yes.n} vs {no.n}.
          Need five in each group.
        </small>
      )}
      {error != null && (
        <small>Average error on later days · {error.toFixed(1)} pts</small>
      )}
    </li>
  );
}

export function WorkInsights({
  model,
  dates,
  trend,
}: Pick<Controls, "model" | "trend"> & { dates: string[] }) {
  const metric = model.metrics.workFocus;
  if (!Object.keys(metric.values).length) return null;
  const { total, average, rows, test } = workPatterns(model, dates);
  return (
    <section className="panel workInsights">
      <div className="row">
        <h2>Focus at work</h2>
        <button
          className="link"
          type="button"
          onClick={() => trend("workFocus", model.today)}
        >
          Trend <ArrowUpRight />
        </button>
      </div>
      {total === 0 ? (
        <p>No work ratings for this period.</p>
      ) : (
        <>
          <div className="focusDifference">
            <strong>{format(metric, average)}</strong>
            <span>
              {total === 1
                ? "1 afternoon rating"
                : "Average across " + total + " afternoons"}
            </span>
          </div>
          {test ? (
            <TestResult test={test} rows={rows} />
          ) : (
            <p>
              {rows.some(enough)
                ? "Compare your work ratings below. After at least 20 paired days we can check which signals help estimate them."
                : "After noon, rate your focus on Overview. Comparisons need five days in each group."}
            </p>
          )}
          {!!rows.length && (
            <details className="focusMore">
              <summary>
                Compare {rows.length} {rows.length === 1 ? "signal" : "signals"}
              </summary>
              <ul>
                {rows.map((row) => (
                  <SignalRow
                    key={row.id}
                    row={row}
                    test={test}
                    rating={metric}
                  />
                ))}
              </ul>
              <p>
                Each date pairs that day’s workout log with the following day’s
                rating, sleep, HRV, readiness and any test finished before noon.
                Each test uses its most recent morning input method. Missing
                pairs are skipped. Groups split at your middle reading, or by
                workout log. Differences show associations and can’t establish a
                cause.
              </p>
              <p>
                To test each signal, we estimate a later rating from similar
                days among the previous 30 paired ratings. We compare errors
                with your average over up to 30 prior ratings. This needs at
                least ten earlier ratings and ten shared test days in this
                period. Smaller errors are better.
              </p>
            </details>
          )}
        </>
      )}
    </section>
  );
}
