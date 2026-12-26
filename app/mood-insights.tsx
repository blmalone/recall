import { useState } from "react";
import { format, moodPattern, type Model } from "../lib/metrics";

type Factor = "sleep" | "workoutDays";

export function MoodInsights({
  model,
  dates,
}: {
  model: Model;
  dates: string[];
}) {
  const [selected, setSelected] = useState<Factor>("sleep");
  const { sleep, mood, workoutDays } = model.metrics;
  const hasSleep = Object.keys(sleep.values).length > 0;
  const hasTraining = !!workoutDays;
  const factor = !hasSleep ? "workoutDays" : !hasTraining ? "sleep" : selected;
  const nights = factor === "sleep";
  const { yes, no, difference, total, unknown, missing, sensitive, threshold } =
    moodPattern(model, dates, factor);
  const enough = Math.min(yes.n, no.n) >= 5 && difference != null;
  const cutoff = format(sleep, threshold);
  const labels = nights
    ? threshold == null
      ? ["Longer sleep", "Shorter sleep"]
      : [`${cutoff} or more`, `Under ${cutoff}`]
    : ["Workout logged", "No workout logged"];

  return (
    <section className="panel moodPatterns" aria-label="Mood patterns">
      <div className="row">
        <h2>Mood patterns</h2>
        {hasSleep && hasTraining ? (
          <fieldset className="segmented" aria-label="Compare mood by">
            <button
              type="button"
              aria-pressed={nights}
              onClick={() => setSelected("sleep")}
            >
              Sleep
            </button>
            <button
              type="button"
              aria-pressed={!nights}
              onClick={() => setSelected("workoutDays")}
            >
              Workouts
            </button>
          </fieldset>
        ) : (
          <small>{nights ? "Sleep" : "Workouts"}</small>
        )}
      </div>
      <div className="moodComparison" aria-live="polite">
        <div>
          {enough ? (
            <>
              <strong>
                {Math.abs(difference) < 1e-8
                  ? "No difference"
                  : format(mood, difference, true)}
              </strong>
              <p>
                {nights
                  ? "Average mood after longer vs shorter sleep"
                  : "Average mood on days with vs without a workout log"}
              </p>
              {sensitive && (
                <small>One day can erase or reverse this difference.</small>
              )}
            </>
          ) : (
            <>
              <b>
                {total} paired {total === 1 ? "day" : "days"}
              </b>
              <p>A comparison needs 5 days in each group.</p>
            </>
          )}
        </div>
        <div className="bars">
          {[yes, no].map(({ avg, n }, i) => (
            <div key={i}>
              <div className="row">
                <span>
                  {labels[i]}
                  {enough && <small> · {n} days</small>}
                </span>
                <b>
                  {enough
                    ? format(mood, avg)
                    : n + (n === 1 ? " day" : " days")}
                </b>
              </div>
              {enough && avg != null && (
                <div className="bar" aria-hidden="true">
                  <span style={{ width: `${avg * 20}%` }} />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <details className="moreDetails">
        <summary>How mood is compared</summary>
        <p>
          {nights
            ? "Each rating goes with the sleep that ended that morning. We split nights at your median sleep time for these dates, in whole minutes."
            : "Workouts on the same date count once. Days without a log need Oura coverage or an explicit zero in HabitKit. You may have rated your mood before exercising."}
        </p>
        <p>
          {total} paired · {missing} without mood · {unknown} without{" "}
          {nights ? "sleep data" : "workout coverage"}. We use completed days
          only. A difference can’t establish cause.
        </p>
      </details>
    </section>
  );
}
