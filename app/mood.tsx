import { useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  LoaderCircle,
  Plus,
  NotebookPen,
  Undo2,
} from "lucide-react";
import { days, shift, prettyDate } from "../lib/calendar";
import {
  moods,
  patterns,
  type Journal,
  type JournalEntry,
} from "../lib/journal";
import { Problem } from "../lib/types";
import { api, message, type Controls } from "./client";
import { DateNav } from "./shared";
import { JournalEditor, type Editing } from "./journal-editor";

export function moodDayLabel(
  date: string,
  level: number | null | undefined,
  weekday = prettyDate(date, "weekday"),
) {
  const mood = level ? moods[level - 1] : "no mood logged";
  return `${weekday}, ${prettyDate(date, "long")}, ${mood}`;
}

export function Face({ level }: { level: number }) {
  const paths = [
    "M7.8 17Q12 10 16.2 17",
    "M8 16Q12 13 16 16",
    "M8 15H16",
    "M8 14Q12 18.5 16 14",
    "M7.5 13.7Q12 21 16.5 13.7",
  ];
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10.25" />
      {level === 5 ? (
        <path d="M6.8 10Q8.4 7.4 10 10M14 10Q15.6 7.4 17.2 10" />
      ) : (
        <>
          <circle cx="8.5" cy="9.5" r=".95" stroke="none" fill="currentColor" />
          <circle
            cx="15.5"
            cy="9.5"
            r=".95"
            stroke="none"
            fill="currentColor"
          />
        </>
      )}
      <path d={paths[level - 1]} />
    </svg>
  );
}

type Props = Pick<Controls, "model" | "reload" | "recordJournal"> & {
  day: string;
  choose?: (day: string) => void;
  selectOverview?: (day: string) => void;
};
export function QuickMood({
  model,
  reload,
  day,
  choose,
  selectOverview,
  recordJournal,
}: Props) {
  const row = model.data.journal?.[day];
  const entry = row?.entry;
  const [pending, setPending] = useState<number | null>();
  const nextChoice = useRef<number | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [undo, setUndo] = useState<{ before?: number; after: number }>();
  const [editing, setEditing] = useState<Editing>();
  const saved = entry?.mood;
  const saving = pending !== undefined;
  const value = saving ? pending : saved;
  const today = day === model.today;
  const hasDetails =
    entry &&
    (entry.impact != null ||
      entry.note ||
      entry.pattern ||
      entry.medication ||
      entry.symptoms);
  async function save(mood?: number, reverse = false) {
    if ((value ?? null) === (mood ?? null)) return;
    setPending(mood ?? null);
    setError("");
    // Show a tap immediately. If the user changes their mind during a
    // request, persist only the latest choice after the first one returns.
    const active = nextChoice.current !== undefined;
    nextChoice.current = mood ?? null;
    if (active) return;
    let current: Journal[string] | null = row ?? null;
    try {
      while ((current?.entry.mood ?? null) !== nextChoice.current) {
        const requested = nextChoice.current;
        const next: JournalEntry = {
          ...current?.entry,
          mood: requested ?? undefined,
        };
        const hasEntry = Object.values(next).some((v) => v !== undefined);
        const result = await api<{ row: Journal[string] | null }>({
          op: "journal",
          day,
          entry: hasEntry ? next : null,
          revision: current?.revision,
        });
        if (
          result.row === undefined ||
          (result.row?.entry.mood ?? null) !== requested
        )
          throw new Problem("Check your saved entry.");
        current = result.row;
        recordJournal(day, current);
      }
      const choice = current?.entry.mood;
      setUndo(
        reverse || !choice || choice === saved
          ? undefined
          : { before: saved, after: choice },
      );
    } catch (e) {
      setError(
        e instanceof Problem && e.status === 409
          ? message(e)
          : "Couldn’t confirm the save. Tap to retry.",
      );
      setUndo(undefined);
      if (e instanceof Problem && [401, 409].includes(e.status)) await reload();
    } finally {
      nextChoice.current = undefined;
      setPending(undefined);
    }
  }
  return (
    <section className="panel quickMood" aria-label="Mood check-in">
      <div className="row">
        <h2>
          {choose
            ? prettyDate(day, "short")
            : today
              ? "How’s your mood today?"
              : `Mood · ${prettyDate(day)}`}
        </h2>
        {choose ? (
          <DateNav
            label="Journal date"
            min="2013-01-01"
            today={model.today}
            value={day}
            set={choose}
          />
        ) : (
          <a
            className="link"
            aria-label="Mood history"
            href={today ? "#journal" : `#journal/${day}`}
          >
            History <ArrowUpRight />
          </a>
        )}
      </div>
      <fieldset className="moodFaces" aria-label="Overall mood for the day">
        {moods.map((label, i) => (
          <button
            type="button"
            key={label}
            data-mood={i + 1}
            aria-pressed={value === i + 1}
            onClick={() => void save(i + 1)}
          >
            <Face level={i + 1} />
            <span>{label}</span>
          </button>
        ))}
      </fieldset>
      <div className="moodFooter">
        <button
          className="link"
          type="button"
          disabled={saving}
          onClick={() => setEditing({ mode: "daily", day, row })}
        >
          {hasDetails ? <NotebookPen /> : <Plus />}
          {hasDetails
            ? entry?.pattern
              ? `${patterns[entry.pattern].label} · Edit`
              : "Edit details"
            : "Window, wave or note"}
        </button>
        <span className="moodSaved" role="status">
          {saving ? (
            <>
              <LoaderCircle className="spin" /> Saving…
            </>
          ) : error ? (
            ""
          ) : saved ? (
            <>
              <Check /> Saved
            </>
          ) : (
            <span className="srOnly">Tap once to save</span>
          )}
        </span>
        {undo && undo.after === saved && (
          <button
            className="link"
            type="button"
            disabled={saving}
            onClick={() => void save(undo.before, true)}
          >
            <Undo2 />
            Undo
          </button>
        )}
        {choose && !today && (
          <button
            className="link"
            type="button"
            disabled={saving}
            onClick={() => choose(model.today)}
          >
            Today
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {selectOverview && (
        <fieldset className="moodWeek" aria-label="Last seven days">
          {days(shift(model.today, -6), model.today).map((d) => {
            const level =
              d === day ? value : model.data.journal?.[d]?.entry.mood;
            const label =
              d === model.today ? "Today" : prettyDate(d, "weekday");
            return (
              <button
                type="button"
                key={d}
                data-mood={level}
                aria-label={moodDayLabel(d, level, label)}
                aria-current={d === day ? "date" : undefined}
                disabled={saving}
                onClick={() => selectOverview(d)}
              >
                <small>{label}</small>
                {level ? <Face level={level} /> : <span aria-hidden="true" />}
              </button>
            );
          })}
        </fieldset>
      )}
      {editing && (
        <JournalEditor
          editing={editing}
          reload={reload}
          close={() => setEditing(undefined)}
        />
      )}
    </section>
  );
}
