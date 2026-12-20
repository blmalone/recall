import { useEffect, useRef } from "react";
import type { Challenge } from "../lib/model";
import { Check, X } from "lucide-react";

export function Choices({
  options,
  correct,
  picked,
  shown,
  onPick,
}: {
  options: string[];
  correct: number;
  picked?: number;
  shown: boolean;
  onPick: (index: number) => void;
}) {
  return (
    <div className="choices-grid">
      {options.map((text, i) => (
        <button
          key={text}
          type="button"
          disabled={shown}
          data-mark={
            shown
              ? i === correct
                ? "right"
                : picked === i
                  ? "wrong"
                  : "other"
              : undefined
          }
          onClick={() => onPick(i)}
        >
          <b>
            {shown && i === correct ? (
              <Check aria-label="Correct option" />
            ) : picked === i ? (
              <X aria-label="Your choice" />
            ) : (
              "ABCD"[i]
            )}
          </b>
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}

export function Practice({
  item,
  label,
  pick,
  onPick,
  advance,
}: {
  item: Challenge;
  label: string;
  advance?: boolean;
  pick?: number;
  onPick: (i: number) => void;
}) {
  const section = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pick !== undefined) feedback.current?.scrollIntoView({ block: "end" });
    else if (advance) section.current?.scrollIntoView({ block: "start" });
  }, [pick, advance, item.question]);
  return (
    <div key={item.question} className="stack practice" ref={section}>
      <span className="meta">{label}</span>
      <h2>{item.question}</h2>
      <Choices
        options={item.choices}
        correct={item.correct}
        shown={pick !== undefined}
        picked={pick}
        onPick={onPick}
      />
      {pick !== undefined && (
        <div role="status" ref={feedback}>
          <b>{pick === item.correct ? "Correct" : "Not quite"}</b>
          <p>{item.explanation}</p>
        </div>
      )}
    </div>
  );
}
