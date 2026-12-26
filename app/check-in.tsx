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
  clarityLabels,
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
  clarity?: number,
) {
  const mood = level ? moods[level - 1] : "no mood logged";
  const mind = clarity ? `, ${clarityLabels[clarity - 1]}` : "";
  return `${weekday}, ${prettyDate(date, "long")}, ${mood}${mind}`;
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

type Ratings = Pick<JournalEntry, "mood" | "clarity">;
function matches(entry: JournalEntry | undefined, ratings: Ratings) {
  return entry?.mood === ratings.mood && entry?.clarity === ratings.clarity;
}

type Props = Pick<Controls, "model" | "reload" | "recordJournal"> & {
  day: string;
  choose?: (day: string) => void;
  selectOverview?: (day: string) => void;
};
export function DailyCheckIn({
  model,
  reload,
  day,
  choose,
  selectOverview,
  recordJournal,
}: Props) {
  const row = model.data.journal?.[day];
  const entry = row?.entry;
  const [pending, setPending] = useState<Ratings>();
  const queued = useRef<{ ratings: Ratings; field: keyof Ratings } | undefined>(
    undefined,
  );
  const [error, setError] = useState("");
  const [undo, setUndo] = useState<{
    field: keyof Ratings;
    before?: number;
    revision: string;
  }>();
  const [editing, setEditing] = useState<Editing>();
  const saving = !!pending;
  const { mood, clarity } = pending ?? entry ?? {};
  const today = day === model.today;
  const week = days(shift(model.today, -6), model.today);
  const recent = week.map((date) => ({
    date,
    entry: date === day ? { mood, clarity } : model.data.journal?.[date]?.entry,
  }));
  const hasMood = recent.some((item) => item.entry?.mood);
  const hasClarity = recent.some((item) => item.entry?.clarity);
  const hasDetails =
    entry &&
    (entry.impact != null ||
      entry.note ||
      entry.pattern ||
      entry.medication ||
      entry.symptoms);
  async function save(field: keyof Ratings, value?: number, reverse = false) {
    if ((queued.current?.ratings ?? entry)?.[field] === value) return;
    // Both controls share one journal revision. Coalesce taps while saving
    // and apply the latest pair to the revision returned by the server.
    const active = queued.current !== undefined;
    const previous = queued.current?.ratings ?? entry;
    const ratings = {
      mood: previous?.mood,
      clarity: previous?.clarity,
      [field]: value,
    };
    queued.current = { ratings, field };
    setPending(ratings);
    setError("");
    setUndo(undefined);
    if (active) return;
    let current: Journal[string] | null = row ?? null;
    try {
      while (!matches(current?.entry, queued.current.ratings)) {
        const requested = queued.current.ratings;
        const next = { ...current?.entry, ...requested };
        const hasEntry = Object.values(next).some((v) => v !== undefined);
        const result = await api<{ row: Journal[string] | null }>({
          op: "journal",
          day,
          entry: hasEntry ? next : null,
          revision: current?.revision,
        });
        if (result.row === undefined || !matches(result.row?.entry, requested))
          throw new Problem("Check your saved entry.");
        current = result.row;
        recordJournal(day, current);
      }
      if (current && !reverse) {
        // Undo only the last field changed, even for a two-tap check-in.
        const last = queued.current.field;
        const after = current.entry[last];
        if (after != null && after !== entry?.[last]) {
          setUndo({
            field: last,
            before: entry?.[last],
            revision: current.revision,
          });
        }
      }
    } catch (e) {
      setError(
        e instanceof Problem && e.status === 409
          ? message(e)
          : "Couldn’t confirm the save. Tap to retry.",
      );
      setUndo(undefined);
      if (e instanceof Problem && [401, 409].includes(e.status)) await reload();
    } finally {
      queued.current = undefined;
      setPending(undefined);
    }
  }
  return (
    <section className="panel checkIn" aria-label="Daily check-in">
      <div className="row">
        <h2>
          {choose
            ? prettyDate(day, "short")
            : today
              ? "Daily check-in"
              : `Check-in · ${prettyDate(day)}`}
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
            aria-label="Check-in history"
            href={today ? "#journal" : `#journal/${day}`}
          >
            History <ArrowUpRight />
          </a>
        )}
      </div>
      <div className="checkInRatings">
        <fieldset>
          <legend>Mood</legend>
          <div className="moodFaces">
            {moods.map((label, i) => (
              <button
                type="button"
                key={label}
                data-mood={i + 1}
                aria-pressed={mood === i + 1}
                onClick={() => void save("mood", i + 1)}
              >
                <Face level={i + 1} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Mental clarity</legend>
          <div className="clarityChoices">
            {clarityLabels.map((label, i) => (
              <button
                type="button"
                key={label}
                aria-pressed={clarity === i + 1}
                onClick={() => void save("clarity", i + 1)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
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
            : "Add details"}
        </button>
        <span className="moodSaved" role="status">
          {saving ? (
            <>
              <LoaderCircle className="spin" /> Saving…
            </>
          ) : error ? (
            ""
          ) : mood || clarity ? (
            <>
              <Check /> Saved
            </>
          ) : (
            <span className="srOnly">Tap once to save</span>
          )}
        </span>
        {undo && undo.revision === row?.revision && (
          <button
            className="link"
            type="button"
            disabled={saving}
            onClick={() => void save(undo.field, undo.before, true)}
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
      {selectOverview && (hasMood || hasClarity) && (
        <fieldset
          className="moodWeek"
          data-clarity={(hasClarity && hasMood) || undefined}
          aria-label="Last seven days"
        >
          {recent.map(({ date: d, entry: dayEntry }) => {
            const level = dayEntry?.mood;
            const label =
              d === model.today ? "Today" : prettyDate(d, "weekday");
            return (
              <button
                type="button"
                key={d}
                data-mood={level}
                aria-label={moodDayLabel(d, level, label, dayEntry?.clarity)}
                aria-current={d === day ? "date" : undefined}
                disabled={saving}
                onClick={() => selectOverview(d)}
              >
                <small>{label}</small>
                {hasMood &&
                  (level ? (
                    <Face level={level} />
                  ) : (
                    <span aria-hidden="true" />
                  ))}
                {hasClarity && (
                  <small>
                    {dayEntry?.clarity
                      ? clarityLabels[dayEntry.clarity - 1]
                      : ""}
                  </small>
                )}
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
