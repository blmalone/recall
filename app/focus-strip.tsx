import { useState } from "react";
import { ArrowRight, ChevronRight, Focus, Pencil, Sun } from "lucide-react";
import { format, type Model } from "../lib/metrics";
import { focusTests } from "../lib/focus";
import { Problem } from "../lib/types";
import { api, message, type Controls } from "./client";

export function timestamp(model: Model, entry: { recorded: string }) {
  return new Date(entry.recorded).toLocaleTimeString("en-US", {
    timeZone: model.data.settings.zone,
    hour: "numeric",
    minute: "2-digit",
  });
}

export function RatingScale({
  question,
  value,
  choose,
  disabled,
}: {
  question: string;
  value?: number;
  choose: (rating: number) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="focusScale" disabled={disabled}>
      <legend>{question}</legend>
      <div>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            type="button"
            key={n}
            aria-pressed={n === value}
            onClick={() => choose(n)}
          >
            {n}
          </button>
        ))}
      </div>
      <small>
        <span>Foggy</span>
        <span>Sharp</span>
      </small>
    </fieldset>
  );
}

type Props = Controls & { date: string };

function WorkRating({ model, date, reload, afternoon, trend }: Props) {
  const rating = model.data.workRatings?.[date];
  const editable = date === model.today && afternoon;
  const [mode, setMode] = useState<"summary" | "edit" | "remove">("summary");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(score: number | null) {
    if (busy) return;
    setError("");
    if (score === rating?.score) {
      setMode("summary");
      return;
    }
    setBusy(true);
    try {
      await api({
        op: "workRating",
        day: date,
        score,
        revision: rating?.revision,
      });
      await reload();
      setMode("summary");
    } catch (e) {
      setError(message(e));
      if (e instanceof Problem && [401, 409].includes(e.status)) {
        setMode("summary");
        await reload();
      }
    } finally {
      setBusy(false);
    }
  }
  function cancel() {
    setMode("summary");
    setError("");
  }
  return (
    <div className="workRating" aria-busy={busy}>
      {rating && mode === "summary" ? (
        <div className="row workSaved">
          <button
            type="button"
            className="workValue"
            onClick={() => trend("workFocus", date)}
            aria-label="Chart focus at work"
          >
            <Sun />
            <span>Focus at work</span>
            <b>{rating.score}/5</b>
          </button>
          <button
            type="button"
            className="link secondary"
            onClick={() => setMode("edit")}
          >
            {editable ? (
              <>
                <Pencil /> Edit
              </>
            ) : (
              <>
                Details <ChevronRight />
              </>
            )}
          </button>
        </div>
      ) : rating && mode === "remove" ? (
        <div className="row workActions">
          <span>Remove this work rating?</span>
          <button
            type="button"
            className="link secondary"
            disabled={busy}
            onClick={cancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button destructive"
            disabled={busy}
            onClick={() => save(null)}
          >
            Remove rating
          </button>
        </div>
      ) : (
        <>
          {editable && (
            <RatingScale
              question="How sharp did you feel during your most demanding work today?"
              value={rating?.score}
              choose={save}
              disabled={busy}
            />
          )}
          {rating && (
            <div className="row workActions">
              <small>
                {rating.score}/5 at {timestamp(model, rating)}
              </small>
              <button
                type="button"
                className="link secondary"
                disabled={busy}
                onClick={() => setMode("remove")}
              >
                Remove
              </button>
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={cancel}
              >
                Cancel
              </button>
            </div>
          )}
        </>
      )}
      <span className="srOnly" role="status">
        {busy
          ? "Saving rating…"
          : rating
            ? "Work rating saved, " + rating.score + " out of 5"
            : ""}
      </span>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function FocusStrip(props: Props) {
  const { model, date, open, afternoon } = props;
  const check = model.data.focus?.[date];
  const today = date === model.today;
  const count = focusTests.filter((test) => check?.[test]).length;
  const complete = count === focusTests.length;
  const work = model.data.workRatings?.[date] || (today && afternoon);
  if (!check && !today && !work) return null;
  return (
    <section className="focusPanel panel" aria-label="Daily focus and work">
      {(today || check) && (
        <button
          type="button"
          className="focusStrip"
          onClick={() => open({ focus: date })}
        >
          <span className="focusMark">
            <Focus />
          </span>
          <span>
            <b>Daily focus</b>
            <small>
              {count
                ? count + " of " + focusTests.length + " complete"
                : "90 sec to 3 min per test"}
            </small>
          </span>
          {complete && check?.reaction ? (
            <>
              <span className="focusSnapshot">
                <b>
                  {format(
                    model.metrics.slowRate,
                    model.metrics.slowRate.values[date],
                  )}{" "}
                  slow or missed
                </b>
                <small>
                  {check.reaction.slow + check.reaction.missed} of{" "}
                  {check.reaction.taps + check.reaction.missed} cues ·{" "}
                  {check.reaction.reaction} ms
                </small>
              </span>
              <ChevronRight />
            </>
          ) : (
            <span className="focusStart">
              {!today ? "Results" : count ? "Continue" : "Choose a test"}{" "}
              <ArrowRight />
            </span>
          )}
        </button>
      )}
      {work && <WorkRating key={date} {...props} />}
    </section>
  );
}
