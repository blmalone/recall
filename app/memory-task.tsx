import {
  useEffect,
  useEffectEvent,
  useState,
  useRef,
  type MouseEvent,
} from "react";
import { useAnswerInput } from "./focus-tasks";
import { ArrowRight, Check, Delete } from "lucide-react";
import {
  initialMemory,
  memoryDigits,
  memoryRounds,
  scoreMemory,
  type MemoryResult,
  type FocusInput,
} from "../lib/focus";

type Run = typeof initialMemory;

// A fresh component for every sequence keeps the answer and timers local
// to one round. An interruption discards only the current sequence.
function Round({
  run,
  interrupt,
  submit,
}: {
  run: Run;
  interrupt: () => void;
  submit: (next: Run, input: FocusInput) => void;
}) {
  const input = useRef<FocusInput | undefined>(undefined);
  const { point, answerInput } = useAnswerInput();
  const [digits] = useState(() => memoryDigits(run.length));
  const [cue, setCue] = useState("ready");
  const [answer, setAnswer] = useState("");
  const pause = useEffectEvent(interrupt);
  const entering = cue === "answer";
  const complete = answer.length === digits.length;
  const last = run.completed === memoryRounds - 1;

  useEffect(() => {
    let timer: number;
    let index = 0;
    function stop() {
      window.clearTimeout(timer);
      window.removeEventListener("blur", interrupted);
      document.removeEventListener("visibilitychange", hidden);
    }
    function interrupted() {
      stop();
      pause();
    }
    function hidden() {
      if (document.hidden) interrupted();
    }
    // One digit per second, separated by a short blank. A suspended tab
    // must never skip digits or leave one on screen for several seconds.
    function wait(ms: number, next: () => void) {
      const deadline = performance.now() + ms;
      timer = window.setTimeout(() => {
        if (document.hidden || performance.now() - deadline > 350)
          interrupted();
        else next();
      }, ms);
    }
    function show() {
      if (index === digits.length) {
        setCue("answer");
        return;
      }
      setCue(digits[index++]);
      wait(750, () => {
        setCue("");
        wait(250, show);
      });
    }
    window.addEventListener("blur", interrupted);
    document.addEventListener("visibilitychange", hidden);
    wait(1000, show);
    return stop;
  }, [digits]);

  function enter(digit: string, event?: MouseEvent<HTMLButtonElement>) {
    input.current ??= answerInput(event);
    setAnswer((value) =>
      value.length < digits.length ? value + digit : value,
    );
  }
  function erase() {
    setAnswer((value) => value.slice(0, -1));
  }
  function finish(value: string, event?: MouseEvent<HTMLButtonElement>) {
    submit(
      scoreMemory(run, digits, value),
      input.current ?? answerInput(event),
    );
  }
  const type = useEffectEvent((event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (
      !/^[0-9]$/.test(event.key) &&
      event.key !== "Backspace" &&
      event.key !== "Enter"
    )
      return;
    // Tab navigation should retain native button activation.
    if (event.key === "Enter" && event.target instanceof HTMLButtonElement)
      return;
    event.preventDefault();
    if (!entering || event.repeat) return;
    if (event.key === "Backspace") erase();
    else if (event.key === "Enter") {
      if (complete) finish(answer);
    } else enter(event.key);
  });
  useEffect(() => {
    const press = (event: KeyboardEvent) => type(event);
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  return (
    <div className="memoryRound" onPointerDownCapture={point}>
      <div className="row">
        <span>
          Round {run.completed + 1} of {memoryRounds}
        </span>
        <span>{digits.length} digits</span>
      </div>
      <div className="memorySteps" aria-hidden="true">
        {Array.from({ length: memoryRounds }, (_, i) => (
          <span
            key={i}
            data-current={i === run.completed}
            data-done={i < run.completed}
          />
        ))}
      </div>
      <div className="memoryStage" role="status" aria-atomic="true">
        {entering ? (
          <>
            <b>Enter in reverse order</b>
            <div className="memorySlots">
              {digits.split("").map((_, i) => (
                <span key={i} data-next={i === answer.length}>
                  {answer[i]}
                </span>
              ))}
            </div>
          </>
        ) : cue === "ready" ? (
          <b>Get ready</b>
        ) : (
          <strong className="memoryDigit">{cue}</strong>
        )}
      </div>
      <div className="matchPad memoryPad" data-active={entering}>
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={!entering || complete}
            onClick={(e) => enter(digit, e)}
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          aria-label="Delete last digit"
          disabled={!answer}
          onClick={erase}
        >
          <Delete />
        </button>
        <button
          type="button"
          disabled={!entering || complete}
          onClick={(e) => enter("0", e)}
        >
          0
        </button>
        <button
          type="button"
          className="memoryNext"
          aria-label={last ? "Finish memory" : "Next round"}
          disabled={!complete}
          onClick={() => finish(answer)}
        >
          {last ? <Check /> : <ArrowRight />}
        </button>
      </div>
      <button
        type="button"
        className="link secondary memoryPass"
        disabled={!entering}
        onClick={(e) => finish("", e)}
      >
        Pass this round
      </button>
    </div>
  );
}

export function MemoryTask({
  done,
}: {
  done: (score: MemoryResult & { input: FocusInput }) => void;
}) {
  const input = useRef<FocusInput | undefined>(undefined);
  const [run, setRun] = useState(initialMemory);
  const [paused, setPaused] = useState(false);
  if (paused)
    return (
      <>
        <p role="alert">
          Round interrupted. Resume round {run.completed + 1} with fresh digits.
          Your completed rounds still count.
        </p>
        <button
          type="button"
          className="button"
          onClick={() => setPaused(false)}
        >
          Resume round <ArrowRight />
        </button>
      </>
    );
  return (
    <Round
      key={run.completed}
      run={run}
      interrupt={() => setPaused(true)}
      submit={(next, method) => {
        input.current ??= method;
        if (next.completed === memoryRounds)
          done({
            span: next.span,
            correct: next.correct,
            input: input.current,
          });
        else setRun(next);
      }}
    />
  );
}
