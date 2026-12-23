import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Grid2X2,
  ListOrdered,
  LoaderCircle,
  Timer,
} from "lucide-react";
import { days, prettyDate, shift } from "../lib/calendar";
import {
  focusTests,
  memoryRounds,
  readingFor,
  type FocusCheck,
  type FocusResult,
  type FocusTest,
} from "../lib/focus";
import { mean, focusKeys, format, type Model } from "../lib/metrics";
import { Problem } from "../lib/types";
import { api, message, type Controls } from "./client";
import { Modal } from "./shared";
import { MatchingTask, ReactionTask } from "./focus-tasks";
import { MemoryTask } from "./memory-task";
import { RatingScale, timestamp } from "./focus-strip";

const tasks = {
  matching: {
    name: "Symbol matching",
    duration: "90 sec",
    icon: Grid2X2,
    hint: "Match symbols to numbers",
    description:
      "Find the symbol in the key and tap its number, or press the matching number key. Both correct matches and errors count.",
    start: "Start matching",
  },
  memory: {
    name: "Working memory",
    duration: "~90 sec",
    icon: ListOrdered,
    hint: "Recall digits in reverse",
    description:
      "Watch one digit at a time. When the keypad lights up, enter the digits in reverse order.",
    start: "Start memory",
  },
  reaction: {
    name: "Reaction time",
    duration: "3 min",
    icon: Timer,
    hint: "Respond to a visual cue",
    description:
      "Tap the box as soon as the circle fills, or press space on a keyboard. Wait for each new cue and keep going until time runs out.",
    start: "Start reaction",
  },
};

function TestList({
  model,
  check,
  select,
}: {
  model: Model;
  check?: FocusCheck;
  select: (test: FocusTest) => void;
}) {
  const count = focusTests.filter((t) => check?.[t]).length;
  return (
    <>
      {count ? (
        <div className="row focusProgress" role="status">
          <b>
            {count} of {focusTests.length} complete
          </b>
          <span aria-hidden="true">
            {focusTests.map((test, i) => (
              <i key={test} data-done={i < count} />
            ))}
          </span>
        </div>
      ) : (
        <p>
          Pick any test. Each saves separately, so you can come back later
          today.
        </p>
      )}
      <div className="testList">
        {focusTests.map((test) => {
          const saved = check?.[test];
          const { name, duration, icon: Icon, hint } = tasks[test];
          return (
            <button
              type="button"
              key={test}
              data-test={test}
              data-saved={!!saved}
              onClick={() => select(test)}
            >
              <span className="testIcon">{saved ? <Check /> : <Icon />}</span>
              <span>
                <b>{name}</b>
                <small>
                  {saved ? "Saved at " + timestamp(model, saved) : hint}
                </small>
              </span>
              <span className="testAction">
                {saved ? "Redo" : duration}
                <ChevronRight />
              </span>
            </button>
          );
        })}
      </div>
      {!count && (
        <small>
          For consistent results, try each test at a similar time each day on
          the same device.
        </small>
      )}
    </>
  );
}

function Results({
  model,
  day,
  check,
  trend,
  remove,
}: {
  model: Model;
  day: string;
  check: FocusCheck;
  trend: Controls["trend"];
  remove: (test?: FocusTest) => void;
}) {
  const dates = days(shift(day, -30), shift(day, -1));
  const { reaction, matching, memory } = check;
  return (
    <>
      <div className="focusRows">
        <div>
          <small>Daily check</small>
          <small>Result</small>
          <small>30-day avg</small>
        </div>
        {focusKeys.map((key) => {
          const metric = model.metrics[key];
          const result = readingFor(check, key);
          if (!result || metric.values[day] == null) return null;
          const { avg, n } = mean(
            dates.map((d) =>
              readingFor(model.data.focus?.[d], key)?.input === result.input
                ? metric.values[d]
                : undefined,
            ),
          );
          const compact = key === "matches" || key === "errors";
          return (
            <button key={key} type="button" onClick={() => trend(key, day)}>
              <span>{metric.name}</span>
              <b style={{ color: metric.color }}>
                {format(metric, metric.values[day], false, compact)}
              </b>
              <small title={n + " previous tests"}>
                {format(metric, avg, false, compact)}
              </small>
              <ArrowUpRight />
            </button>
          );
        })}
      </div>
      <details className="focusMore">
        <summary>How to read this</summary>
        {reaction && (
          <p>
            Reaction time is the middle value of {reaction.taps} timed taps.{" "}
            {reaction.slow} took at least 500 ms. You missed {reaction.missed}{" "}
            cues and tapped early {reaction.early} times. Slow and missed cues
            count toward the percentage. Early taps don’t. Lower is better.
          </p>
        )}
        {matching && (
          <p>Matches and errors count your answers over 90 seconds.</p>
        )}
        {memory && (
          <p>
            You reversed {memory.correct} of {memoryRounds} sequences exactly.
            Digit span is the longest one you got right. A pass counts as a
            miss. Longer sequences are harder, so read accuracy alongside span.
          </p>
        )}
        <p>
          Averages use the same test and input method over the preceding 30
          days. Missing tests are skipped. Felt alertness shows your first saved
          test’s rating.
        </p>
        {focusTests.map((test) => {
          const saved = check[test];
          return (
            saved && (
              <div key={test} className="row savedTest">
                <span>
                  {tasks[test].name}
                  <small>
                    {timestamp(model, saved)} · {saved.input} · Alertness{" "}
                    {saved.alertness}/5
                  </small>
                </span>
                <button
                  type="button"
                  className="link"
                  aria-label={"Remove " + tasks[test].name}
                  onClick={() => remove(test)}
                >
                  Remove
                </button>
              </div>
            )
          );
        })}
        {Object.keys(check).length > 1 && (
          <button type="button" onClick={() => remove()} className="link">
            Remove this check
          </button>
        )}
      </details>
    </>
  );
}

type Step = "choose" | "ready" | "run" | "saving" | "refresh" | "remove";
type Attempt = { test: FocusTest; replace?: string };
type Revisions = Partial<Record<FocusTest, string>>;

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
  const today = day === model.today;
  const check = day ? model.data.focus?.[day] : undefined;
  const [step, setStep] = useState<Step>(day ? "choose" : "remove");
  const [attempt, setAttempt] = useState<Attempt>();
  const [alertness, setAlertness] = useState(0);
  const [ratedAt, setRatedAt] = useState(0);
  const [unsaved, setUnsaved] = useState<FocusResult>();
  const [removal, setRemoval] = useState<{
    test?: FocusTest;
    revisions: Revisions;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const task = attempt && tasks[attempt.test];
  const removing = step === "remove";
  function start(next: Step) {
    setError("");
    setStep(next);
  }
  function select(test: FocusTest) {
    // Keep the revision the user saw, even if this tab refreshes mid-test.
    setAttempt({ test, replace: check?.[test]?.revision });
    if (Date.now() - ratedAt > 600_000) setAlertness(0);
    setUnsaved(undefined);
    start("ready");
  }
  function remove(test?: FocusTest) {
    const revisions: Revisions = {};
    for (const t of focusTests) {
      const saved = check?.[t];
      if (saved && (!test || t === test)) revisions[t] = saved.revision;
    }
    setRemoval({ test, revisions });
    start("remove");
  }
  async function save(result?: FocusResult) {
    if (busy) return;
    setBusy(true);
    setError("");
    if (result) {
      setUnsaved(result);
      setStep("saving");
    }
    try {
      if (result)
        await api({
          op: "focus",
          day,
          check: result,
          replace: attempt?.replace,
        });
      else if (removing)
        await api({ op: "removeFocus", day, revisions: removal?.revisions });
      // Refreshing after a confirmed write must never repeat it.
      if (result) setUnsaved(undefined);
      const refreshed = await reload();
      if (removing && (!today || !removal?.test || !refreshed)) close();
      else setStep(refreshed ? "choose" : "refresh");
    } catch (e) {
      setError(message(e));
      if (e instanceof Problem && [401, 409].includes(e.status)) {
        await reload();
        setUnsaved(undefined);
        setStep("choose");
      }
    } finally {
      setBusy(false);
    }
  }
  function interrupted(reason: string) {
    setError(reason);
    setStep("ready");
  }
  const title = removing
    ? !day
      ? "Clear focus history?"
      : removal?.test
        ? "Remove this result?"
        : "Remove this check?"
    : step === "ready" || step === "run"
      ? (task?.name ?? "Daily focus")
      : step === "refresh"
        ? "Result saved"
        : step === "saving"
          ? "Test complete"
          : "Daily focus";

  function content() {
    if (removing)
      return (
        <>
          <p>
            {!day
              ? "This permanently removes all daily tests and work ratings."
              : "This permanently removes " +
                (removal?.test
                  ? tasks[removal.test].name.toLowerCase()
                  : "all tests") +
                " for " +
                prettyDate(day, "long") +
                "."}{" "}
            Your other health data stays in place.
          </p>
          <div className="row">
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => (day ? start("choose") : close())}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button destructive"
              disabled={busy}
              onClick={() => save()}
            >
              {!day
                ? "Clear all checks"
                : removal?.test
                  ? "Remove result"
                  : "Remove check"}
            </button>
          </div>
        </>
      );
    if (step === "refresh")
      return (
        <>
          <p>Your test was saved. Reconnect to see the result.</p>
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
    if (step === "saving")
      return busy ? (
        <p className="row" role="status">
          Saving your result… <LoaderCircle className="spin" />
        </p>
      ) : (
        <>
          <p>
            We couldn’t confirm this result. Keep this window open to retry.
          </p>
          <button
            type="button"
            className="button"
            disabled={!unsaved}
            onClick={() => void save(unsaved)}
          >
            Retry save
          </button>
        </>
      );
    if (step === "choose")
      return (
        <>
          {today ? (
            <TestList model={model} check={check} select={select} />
          ) : check && day ? (
            <p>{prettyDate(day, "long")}</p>
          ) : (
            <p>This day has ended. Open today’s tests from Overview.</p>
          )}
          {check && day && (
            <>
              <Results
                model={model}
                check={check}
                day={day}
                trend={trend}
                remove={remove}
              />
              <div className="row focusActions">
                <a className="link" href="#insights">
                  View insights <ArrowRight />
                </a>
                <button type="button" className="button" onClick={close}>
                  Done
                </button>
              </div>
            </>
          )}
        </>
      );
    if (!today || !task || !attempt)
      return <p>This day has ended. Open today’s tests from Overview.</p>;
    if (step === "ready")
      return (
        <>
          <div className="row testReady">
            <button
              type="button"
              className="link secondary"
              onClick={() => start("choose")}
            >
              <ArrowLeft /> All tests
            </button>
            <small>{task.duration}</small>
          </div>
          <p>{task.description}</p>
          {attempt.test === "memory" && (
            <>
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
              <small>
                {memoryRounds} rounds. The length adapts to your answers. Take
                your time entering them. Passing counts as a miss.
              </small>
            </>
          )}
          <RatingScale
            question="How alert do you feel?"
            value={alertness}
            choose={(score) => {
              setAlertness(score);
              setRatedAt(Date.now());
            }}
          />
          <button
            type="button"
            className="button"
            disabled={!alertness}
            onClick={() => start("run")}
          >
            {attempt.replace ? "Start redo" : task.start} <ArrowRight />
          </button>
          <small>
            {attempt.replace
              ? "Finishing replaces only this test. You can cancel to keep your saved result."
              : "This result saves automatically when you finish."}
          </small>
        </>
      );
    switch (attempt.test) {
      case "reaction":
        return (
          <ReactionTask
            retry={interrupted}
            done={(r) => void save({ ...r, test: "reaction", alertness })}
          />
        );
      case "matching":
        return (
          <MatchingTask
            retry={interrupted}
            done={(r) => void save({ ...r, test: "matching", alertness })}
          />
        );
      case "memory":
        return (
          <MemoryTask
            done={(r) => void save({ ...r, test: "memory", alertness })}
          />
        );
    }
  }
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close();
      }}
      backdropClose={step !== "run" && !busy}
    >
      <div className="focusFlow">
        {error && <p role="alert">{error}</p>}
        {content()}
      </div>
    </Modal>
  );
}
