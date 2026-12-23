import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Focus,
  LoaderCircle,
} from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import type { FocusCheck, FocusResult } from "../lib/focus";
import { mean, focusKeys, format, type Model } from "../lib/metrics";
import { Problem } from "../lib/types";
import { api, message, type Controls } from "./client";
import { Modal } from "./shared";
import { MatchingTask, ReactionTask, type Reactions } from "./focus-tasks";

function timestamp(model: Model, check: FocusCheck) {
  return new Date(check.recorded).toLocaleTimeString("en-US", {
    timeZone: model.data.settings.zone,
    hour: "numeric",
    minute: "2-digit",
  });
}

export function FocusStrip({
  model,
  date,
  open,
}: Pick<Controls, "model" | "open"> & { date: string }) {
  const check = model.data.focus?.[date];
  if (!check && date !== model.today) return null;
  return (
    <button
      type="button"
      className="focusStrip panel"
      onClick={() => open({ focus: date })}
    >
      <span className="focusMark">
        <Focus />
      </span>
      <span>
        <b>Daily focus</b>
        <small>
          {check
            ? timestamp(model, check) + " · " + check.input
            : "Alertness, reaction time & matching"}
        </small>
      </span>
      {check ? (
        <>
          <span className="focusSnapshot">
            <b>{check.reaction} ms</b>
            <small>
              {check.alertness}/5 alertness · {check.matches} correct
            </small>
          </span>
          <ChevronRight />
        </>
      ) : (
        <span className="focusStart">
          Start · 4½ min <ArrowRight />
        </span>
      )}
    </button>
  );
}

function Results({
  model,
  day,
  check,
  trend,
  remove,
  close,
}: {
  model: Model;
  day: string;
  check: FocusCheck;
  trend: Controls["trend"];
  remove: () => void;
  close: () => void;
}) {
  const dates = days(shift(day, -30), shift(day, -1)).filter(
    (date) => model.data.focus?.[date]?.input === check.input,
  );
  function average(key: string) {
    return mean(dates.map((date) => model.metrics[key].values[date])).avg;
  }
  const change = Math.round(
    check.reaction - (average("reaction") ?? check.reaction),
  );
  let note = "Keep checking on this device to build your 30-day average.";
  if (dates.length >= 5)
    note =
      change === 0
        ? "Your reaction time matched your recent average."
        : `You responded ${Math.abs(change)} ms ${change < 0 ? "faster" : "slower"} than your average over the previous ${dates.length} checks.`;
  return (
    <>
      <p>
        {prettyDate(day, "long")} · {timestamp(model, check)} · {check.input}
      </p>
      <div className="focusRows">
        <div>
          <small>Daily check</small>
          <small>Result</small>
          <small>30-day avg</small>
        </div>
        {focusKeys.map((key) => {
          const metric = model.metrics[key];
          const avg = average(key);
          return (
            <button type="button" key={key} onClick={() => trend(key, day)}>
              <span>{metric.name}</span>
              <b style={{ color: metric.color }}>
                {format(
                  metric,
                  metric.values[day],
                  false,
                  key === "matches" || key === "errors",
                )}
              </b>
              <small title={dates.length + " previous checks"}>
                {format(metric, avg, false, true)}
              </small>
              <ArrowUpRight />
            </button>
          );
        })}
      </div>
      <p>{note}</p>
      <details className="focusMore">
        <summary>How to read this</summary>
        <p>
          Reaction time is the middle value of {check.taps} timed taps.{" "}
          {check.slow} took at least 500 ms. You missed {check.missed} cues and
          tapped early {check.early} times. Slow and missed cues count toward
          the percentage. Early taps don’t.
        </p>
        <p>
          Matches and errors count your answers over 90 seconds. Averages use
          the same input method over the previous 30 calendar days. Practice and
          device timing can affect results.
        </p>
        <button type="button" onClick={remove} className="link">
          Remove this check
        </button>
      </details>
      <div className="row">
        <a className="link" href="#insights">
          View insights <ArrowRight />
        </a>
        <button type="button" className="button" onClick={close}>
          Done
        </button>
      </div>
    </>
  );
}

type Step = "intro" | "tapping" | "ready" | "matching" | "finish" | "remove";
export function FocusDialog({
  model,
  requested,
  trend,
  reload,
  close,
}: {
  model: Model;
  requested: string | null;
  trend: Controls["trend"];
  reload: () => Promise<void>;
  close: () => void;
}) {
  const [day] = useState(requested === "today" ? model.today : requested);
  const check = day ? model.data.focus?.[day] : undefined;
  const [step, setStep] = useState<Step>(day ? "intro" : "remove");
  const [alertness, setAlertness] = useState(0);
  const [reaction, setReaction] = useState<Reactions>();
  const [unsaved, setUnsaved] = useState<FocusResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = step === "tapping" || step === "matching";
  const removing = step === "remove";

  async function save(result?: FocusResult) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(
        result
          ? { op: "focus", day, check: result }
          : { op: "removeFocus", day },
      );
      await reload();
      if (!result) close();
    } catch (e) {
      setError(message(e));
      if (e instanceof Problem && [401, 409].includes(e.status)) await reload();
    } finally {
      setBusy(false);
    }
  }
  function start(next: Step) {
    setError("");
    setStep(next);
  }
  const titles = {
    intro: "Daily focus",
    tapping: "Reaction time",
    ready: "Symbol matching",
    matching: "Symbol matching",
    finish: "Check complete",
    remove: day ? "Remove this check?" : "Clear focus history?",
  };
  const title = check && !removing ? titles.intro : titles[step];
  function content() {
    if (removing)
      return (
        <>
          <p>
            {day
              ? "This permanently removes your result for " +
                prettyDate(day, "long") +
                "."
              : "This permanently removes all your daily focus checks."}{" "}
            Your other health data stays in place.
          </p>
          <div className="row">
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => (day ? start("intro") : close())}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button destructive"
              disabled={busy}
              onClick={() => save()}
            >
              {day ? "Remove check" : "Clear all checks"}
            </button>
          </div>
        </>
      );
    if (check && day)
      return (
        <Results
          check={check}
          model={model}
          day={day}
          trend={trend}
          remove={() => start("remove")}
          close={close}
        />
      );
    if (day !== model.today)
      return <p>This day has ended. Open today’s check from Overview.</p>;
    if (step === "intro")
      return (
        <>
          <p>
            Use the same device around the same time each day, ideally before
            coffee or training.
          </p>
          <fieldset className="focusScale">
            <legend>How alert do you feel?</legend>
            <div>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  type="button"
                  key={n}
                  aria-pressed={n === alertness}
                  onClick={() => setAlertness(n)}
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
          <div className="focusInstructions">
            <h3>Reaction time · 3 min</h3>
            <p>
              Tap once as soon as the circle fills. On a keyboard, press space.
              Keep going until time runs out.
            </p>
            <small>Then match symbols to numbers for 90 seconds.</small>
          </div>
          <button
            type="button"
            className="button"
            disabled={!alertness}
            onClick={() => start("tapping")}
          >
            Start check <ArrowRight />
          </button>
          <small>
            One private result per day. For tracking changes in your own
            performance only.
          </small>
        </>
      );
    if (step === "tapping")
      return (
        <ReactionTask
          done={(result) => {
            setReaction(result);
            start("ready");
          }}
          retry={(why) => {
            setError(why);
            setStep("intro");
          }}
        />
      );
    if (step === "ready")
      return (
        <>
          <small className="eyebrow">Step 2 of 2 · 90 seconds</small>
          <p>
            Find the symbol in the key at the top. Choose its number using the
            buttons or number keys. The symbol changes after every answer.
          </p>
          <div className="focusInstructions">
            <h3>Keep a steady pace</h3>
            <p>
              Both correct matches and errors count. Your check saves
              automatically at the end.
            </p>
          </div>
          <button
            type="button"
            className="button"
            onClick={() => start("matching")}
          >
            Start matching <ArrowRight />
          </button>
        </>
      );
    if (step === "matching" && reaction)
      return (
        <MatchingTask
          input={reaction.input}
          done={(result) => {
            const summary = { ...reaction, ...result, alertness };
            setUnsaved(summary);
            start("finish");
            void save(summary);
          }}
          retry={(why) => {
            setError(why);
            setStep("ready");
          }}
        />
      );
    if (busy)
      return (
        <p className="row" role="status">
          Saving your check… <LoaderCircle className="spin" />
        </p>
      );
    return (
      <>
        <p>We couldn’t confirm your result. Keep this window open to retry.</p>
        <button
          type="button"
          disabled={!unsaved}
          className="button"
          onClick={() => {
            if (unsaved) void save(unsaved);
          }}
        >
          Retry save
        </button>
      </>
    );
  }
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close();
      }}
      backdropClose={!active && !busy}
    >
      <div className="focusFlow">
        {error && <p role="alert">{error}</p>}
        {content()}
      </div>
    </Modal>
  );
}
