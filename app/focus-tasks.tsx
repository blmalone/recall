import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { Circle, Diamond, Plus, Square, Star, Triangle } from "lucide-react";
import {
  earlyMs,
  matchingMs,
  reactionMs,
  reactionSummary,
  timeoutMs,
  type FocusInput as Input,
} from "../lib/focus";

type Reactions = NonNullable<ReturnType<typeof reactionSummary>> & {
  input: Input;
};
type Matching = { matches: number; errors: number; input: Input };

// Mobile WebKit can report a touch as a mouse click. Read pointerdown
// instead, then count the input only when the button is activated.
export function useAnswerInput() {
  const pointer = useRef<Input>("mouse");
  function point(event: PointerEvent) {
    if (event.isPrimary)
      pointer.current = event.pointerType === "mouse" ? "mouse" : "touch";
  }
  function answerInput(event?: MouseEvent<HTMLButtonElement>): Input {
    return event?.detail ? pointer.current : "keyboard";
  }
  return { point, answerInput };
}

// Use elapsed time, never the number of timer callbacks. Switching apps,
// locking the screen or a stalled main thread invalidates just this stage.
function useClock(
  duration: number,
  interrupt: (why: string) => void,
  finish: () => void,
  tick?: (now: number, left: number) => void,
) {
  const [seconds, setSeconds] = useState(duration / 1000);
  const end = useRef(0);
  const frame = useEffectEvent((now: number, left: number) =>
    tick?.(now, left),
  );
  const complete = useEffectEvent(finish);
  const pause = useEffectEvent(interrupt);
  useEffect(() => {
    let previous = performance.now(),
      previousWall = Date.now(),
      id = 0;
    let shown = duration / 1000;
    end.current = previous + duration;
    function stop() {
      end.current = 0;
      cancelAnimationFrame(id);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("blur", interrupted);
    }
    function interrupted() {
      stop();
      pause(
        "Check interrupted. Keep this screen open and try this step again.",
      );
    }
    function hidden() {
      if (document.hidden) interrupted();
    }
    function loop() {
      const now = performance.now();
      if (
        document.hidden ||
        now - previous > 1000 ||
        Date.now() - previousWall > 1000
      ) {
        interrupted();
        return;
      }
      previous = now;
      previousWall = Date.now();
      const left = end.current - now;
      if (left <= 0) {
        stop();
        complete();
        return;
      }
      frame(now, left);
      const next = Math.ceil(left / 1000);
      if (shown !== next) {
        shown = next;
        setSeconds(shown);
      }
      id = requestAnimationFrame(loop);
    }
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("blur", interrupted);
    id = requestAnimationFrame(loop);
    return stop;
  }, [duration]);
  return { seconds, end };
}

function Clock({ seconds, duration }: { seconds: number; duration: number }) {
  return (
    <div className="focusClock">
      <progress
        aria-label="Time elapsed"
        value={duration / 1000 - seconds}
        max={duration / 1000}
      />
      <span>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
    </div>
  );
}

const delay = () => 1500 + Math.random() * 2500;
export function ReactionTask({
  done,
  retry,
}: {
  done: (summary: Reactions) => void;
  retry: (reason: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [label, setLabel] = useState("Wait");
  const current = useRef({
    next: 0,
    shown: 0,
    times: [] as number[],
    early: 0,
    missed: 0,
    input: undefined as Input | undefined,
  });
  useEffect(() => {
    button.current?.focus({ preventScroll: true });
    current.current.next = performance.now() + delay();
  }, []);
  function reset(now: number, message: string) {
    const s = current.current;
    s.shown = 0;
    s.next = now + delay();
    setLabel(message);
  }
  const { seconds, end } = useClock(
    reactionMs,
    retry,
    () => {
      const { times, missed, early, input } = current.current;
      const summary = reactionSummary(times, missed, early);
      if (summary && input) done({ ...summary, input });
      else
        retry(
          "Too few reliable taps. Wait until the circle fills, then tap once.",
        );
    },
    (now, left) => {
      const s = current.current;
      if (s.shown) {
        if (now - s.shown >= timeoutMs) {
          s.missed++;
          reset(now, "Missed");
        }
      } else if (now >= s.next && left >= timeoutMs) {
        // Commit the cue in this frame before starting the response clock.
        flushSync(() => setLabel("Tap"));
        s.shown = performance.now();
      }
    },
  );
  function respond(input: Input) {
    const now = performance.now(),
      s = current.current;
    if (now >= end.current || (s.input && s.input !== input)) return;
    const elapsed = now - s.shown;
    if (!s.shown || elapsed < earlyMs) {
      s.early++;
      reset(now, "Too soon");
    } else if (elapsed >= timeoutMs) {
      s.missed++;
      reset(now, "Missed");
    } else {
      s.input = input;
      s.times.push(elapsed);
      reset(now, "Wait");
    }
  }
  return (
    <>
      <Clock duration={reactionMs} seconds={seconds} />
      <button
        type="button"
        ref={button}
        className="tapZone"
        data-ready={label === "Tap"}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.preventDefault();
          respond(e.pointerType === "mouse" ? "mouse" : "touch");
        }}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            if (!e.repeat) respond("keyboard");
          }
        }}
      >
        <span>{label}</span>
      </button>
      <p className="taskHelp">
        {current.current.input === "keyboard"
          ? "Press space when the circle fills."
          : current.current.input
            ? "Tap the box when the circle fills."
            : "Tap the box or press space when the circle fills."}
      </p>
    </>
  );
}

const symbols = [Circle, Star, Triangle, Plus, Diamond, Square];
const labels = ["Circle", "Star", "Triangle", "Plus", "Diamond", "Square"];
function randomKey() {
  const key = symbols.map((_, i) => i);
  for (let i = key.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [key[i], key[j]] = [key[j], key[i]];
  }
  return key;
}
export function MatchingTask({
  done,
  retry,
}: {
  done: (summary: Matching) => void;
  retry: (reason: string) => void;
}) {
  const { point, answerInput } = useAnswerInput();
  const [key] = useState(randomKey);
  const [target, setTarget] = useState(() =>
    Math.floor(Math.random() * symbols.length),
  );
  const result = useRef({
    matches: 0,
    errors: 0,
    input: undefined as Input | undefined,
  });
  const Target = symbols[key[target]];
  const { seconds, end } = useClock(matchingMs, retry, () => {
    const { matches, errors, input } = result.current;
    if (!input || matches + errors < 5)
      retry("Too few answers. Use the key to match each symbol to its number.");
    else done({ matches, errors, input });
  });
  function answer(index: number, event?: MouseEvent<HTMLButtonElement>) {
    if (performance.now() >= end.current) return;
    result.current.input ??= answerInput(event);
    if (index === target) result.current.matches++;
    else result.current.errors++;
    // Always change the prompt, even after an error.
    const offset = 1 + Math.floor(Math.random() * (key.length - 1));
    setTarget((target + offset) % key.length);
  }
  const digit = useEffectEvent((event: KeyboardEvent) => {
    if (
      !event.repeat &&
      /^[1-6]$/.test(event.key) &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey
    )
      answer(Number(event.key) - 1);
  });
  useEffect(() => {
    const press = (event: KeyboardEvent) => digit(event);
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  return (
    <>
      <Clock seconds={seconds} duration={matchingMs} />
      <div className="matchKey">
        {key.map((id, i) => {
          const SymbolIcon = symbols[id];
          return (
            <span
              key={id}
              aria-label={labels[id] + " is " + (i + 1)}
              role="img"
            >
              <SymbolIcon />
              {i + 1}
            </span>
          );
        })}
      </div>
      <div className="matchTarget" aria-live="polite">
        <Target aria-label={labels[key[target]]} role="img" />
      </div>
      <div className="matchPad" onPointerDownCapture={point}>
        {key.map((id, i) => (
          <button type="button" key={id} onClick={(event) => answer(i, event)}>
            {i + 1}
          </button>
        ))}
      </div>
      <p className="taskHelp">Tap the matching number or press its key.</p>
    </>
  );
}
