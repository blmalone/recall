import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  RotateCcw,
  LoaderCircle,
} from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import { memoryRounds, type FocusCheck, type FocusResult } from "../lib/focus";
import { mean, focusKeys, format, type Model } from "../lib/metrics";
import { Problem } from "../lib/types";
import { api, message, type Controls } from "./client";
import { Modal } from "./shared";
import { MatchingTask, ReactionTask, type Reactions } from "./focus-tasks";
import { MemoryTask } from "./memory-task";
import { RatingScale, timestamp } from "./focus-strip";

function Results({
  model,
  day,
  check,
  trend,
  remove,
  redo,
  close,
}: {
  model: Model;
  day: string;
  check: FocusCheck;
  trend: Controls["trend"];
  remove: () => void;
  redo: () => void;
  close: () => void;
}) {
  const dates = days(shift(day, -30), shift(day, -1)).filter(
    (date) => model.data.focus?.[date]?.input === check.input,
  );
  function previous(key: string) {
    return mean(dates.map((date) => model.metrics[key].values[date]));
  }
  const slow = check.slow + check.missed;
  const cues = check.taps + check.missed;
  const metric = model.metrics.slowRate;
  const rate = format(metric, metric.values[day]);
  const prior = format(metric, previous("slowRate").avg);
  let note = "Keep checking on this device to build your 30-day average.";
  if (dates.length >= 5) {
    note =
      rate === prior
        ? `Your slow or missed rate matched the average of your previous ${dates.length} checks.`
        : `Slow or missed cues made up ${rate} of this check, compared with ${prior} over your previous ${dates.length} checks.`;
  }
  return (
    <>
      <p>
        {prettyDate(day, "long")} · {timestamp(model, check)} · {check.input}
      </p>
      <div className="lapseSummary">
        <strong>
          {slow} <span>of {cues}</span>
        </strong>
        <span>
          Slow or missed cues<small>Lower is better</small>
        </span>
      </div>
      <div className="focusRows">
        <div>
          <small>Daily check</small>
          <small>Result</small>
          <small>30-day avg</small>
        </div>
        {focusKeys.map((key) => {
          const metric = model.metrics[key];
          if (metric.values[day] == null) return null;
          const { avg, n } = previous(key);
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
              <small title={n + " previous checks"}>
                {format(
                  metric,
                  avg,
                  false,
                  key === "errors" || key === "matches",
                )}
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
        {check.memory && (
          <p>
            You reversed {check.memory.correct} of {memoryRounds} sequences
            exactly. Digit span is the longest one you got right. A pass counts
            as a miss. Longer sequences are harder, so read accuracy alongside
            span.
          </p>
        )}
        <button type="button" onClick={remove} className="link">
          Remove this check
        </button>
      </details>
      <div className="row focusActions">
        {day === model.today && (
          <button type="button" className="link secondary" onClick={redo}>
            <RotateCcw /> Redo
          </button>
        )}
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

type Step =
  | "intro"
  | "tapping"
  | "ready"
  | "matching"
  | "memoryReady"
  | "memory"
  | "finish"
  | "refresh"
  | "remove";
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
  reload: Controls["reload"];
  close: () => void;
}) {
  const [day] = useState(requested === "today" ? model.today : requested);
  // Capture the version at the start of a redo. A background refresh must
  // never silently retarget the replacement to a newer check.
  const [replace, setReplace] = useState<string>();
  const check = day && !replace ? model.data.focus?.[day] : undefined;
  const [step, setStep] = useState<Step>(day ? "intro" : "remove");
  const [alertness, setAlertness] = useState(0);
  const [reaction, setReaction] = useState<Reactions>();
  const [unsaved, setUnsaved] = useState<FocusResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = step === "tapping" || step === "matching" || step === "memory";
  const removing = step === "remove";

  async function save(result?: FocusResult) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      // A confirmed write must never be repeated just to refresh the result.
      if (result) await api({ op: "focus", day, check: result, replace });
      else if (removing)
        await api({ op: "removeFocus", day, revision: check?.revision });
      const refreshed = await reload();
      if (removing) close();
      else if (!refreshed) setStep("refresh");
      else {
        setReplace(undefined);
        setStep("intro");
      }
    } catch (e) {
      setError(message(e));
      if (e instanceof Problem && [401, 409].includes(e.status)) {
        await reload();
        setReplace(undefined);
        setStep("intro");
      }
    } finally {
      setBusy(false);
    }
  }
  function start(next: Step) {
    setError("");
    setStep(next);
  }
  const titles = {
    intro: replace ? "Redo daily focus" : "Daily focus",
    tapping: "Reaction time",
    ready: "Symbol matching",
    matching: "Symbol matching",
    memoryReady: "Working memory",
    memory: "Working memory",
    finish: "Check complete",
    refresh: "Check saved",
    remove: day ? "Remove this check?" : "Clear focus history?",
  };
  const title = check && !removing ? titles.intro : titles[step];
  function content() {
    if (step === "refresh")
      return (
        <>
          <p>Your check was saved. Reconnect to see your result.</p>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => save()}
          >
            {busy ? "Refreshing…" : "Refresh result"}
          </button>
        </>
      );
    if (removing)
      return (
        <>
          <p>
            {day
              ? "This permanently removes your result for " +
                prettyDate(day, "long") +
                "."
              : "This permanently removes all your daily checks and work ratings."}{" "}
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
          redo={() => {
            setReplace(check.revision);
            setAlertness(0);
            setUnsaved(undefined);
            setReaction(undefined);
            start("intro");
          }}
          close={close}
        />
      );
    if (day !== model.today)
      return <p>This day has ended. Open today’s check from Overview.</p>;
    if (step === "intro")
      return (
        <>
          <p>
            {replace
              ? "Finishing all three steps replaces today’s check. Cancel to keep your saved result."
              : "Use the same device around the same time each day, ideally before coffee or training."}
          </p>
          <RatingScale
            question="How alert do you feel?"
            value={alertness}
            choose={setAlertness}
          />
          <div className="focusInstructions">
            <h3>Reaction time · 3 min</h3>
            <p>
              Tap once as soon as the circle fills. On a keyboard, press space.
              Keep going until time runs out.
            </p>
            <small>
              Next, match symbols for 90 seconds and recall digits in reverse
              for about 90 seconds.
            </small>
          </div>
          <button
            type="button"
            className="button"
            disabled={!alertness}
            onClick={() => start("tapping")}
          >
            {replace ? "Start redo" : "Start check"} <ArrowRight />
          </button>
          {replace ? (
            <>
              <small>
                Only checks finished before noon count toward morning
                comparisons with work.
              </small>
              <button
                type="button"
                className="link secondary"
                onClick={() => {
                  setReplace(undefined);
                  start("intro");
                }}
              >
                Keep saved result
              </button>
            </>
          ) : (
            <small>
              One private result per day. You can redo today’s check.
            </small>
          )}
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
          <small className="eyebrow">Step 2 of 3 · 90 seconds</small>
          <p>
            Find the symbol in the key at the top. Choose its number using the
            buttons or number keys. The symbol changes after every answer.
          </p>
          <div className="focusInstructions">
            <h3>Keep a steady pace</h3>
            <p>
              Both correct matches and errors count. Working memory comes next.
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
            setUnsaved({ ...reaction, ...result, alertness });
            start("memoryReady");
          }}
          retry={(why) => {
            setError(why);
            setStep("ready");
          }}
        />
      );
    if (step === "memoryReady")
      return (
        <>
          <small className="eyebrow">Step 3 of 3 · About 90 seconds</small>
          <p>
            Watch one digit at a time. When the keypad lights up, enter the
            digits in reverse order.
          </p>
          <div className="memoryExample">
            <div>
              <small>You see</small>
              <b>7 2 9 4</b>
            </div>
            <ArrowRight />
            <div>
              <small>You enter</small>
              <b>4 9 2 7</b>
            </div>
          </div>
          <p>
            {memoryRounds} rounds. The length adapts to your answers. Take your
            time entering them. Passing counts as a miss.
          </p>
          <button
            type="button"
            className="button"
            onClick={() => start("memory")}
          >
            Start memory <ArrowRight />
          </button>
          <small>
            {replace
              ? "Finishing replaces today’s saved check."
              : "Your check saves automatically after the last round."}
          </small>
        </>
      );
    if (step === "memory" && unsaved)
      return (
        <MemoryTask
          done={(memory) => {
            const summary = { ...unsaved, memory };
            setUnsaved(summary);
            start("finish");
            void save(summary);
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
